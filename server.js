const express = require('express');
const session = require('express-session');
const bcrypt = require('bcrypt');
const path = require('path');

const pool = require('./config/db');
const { requireAuth, requireRole } = require('./middleware/auth');

const app = express();
const PORT = 3001;

app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(
  session({
    secret: 'change_this_to_a_long_random_secret',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax'
    }
  })
);

app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.success = req.session.success || null;
  res.locals.error = req.session.error || null;
  delete req.session.success;
  delete req.session.error;
  next();
});

function redirectByRole(role) {
  if (role === 'admin') return '/admin/dashboard';
  if (role === 'instructor') return '/instructor/dashboard';
  return '/dashboard';
}

async function getCourseById(courseId) {
  const [rows] = await pool.query(
    `
      SELECT c.*,
             u.full_name AS instructor_name,
             cat.name AS category_name
      FROM courses c
      LEFT JOIN users u ON c.instructor_id = u.id
      LEFT JOIN categories cat ON c.category_id = cat.id
      WHERE c.id = ?
      LIMIT 1
    `,
    [courseId]
  );
  return rows[0] || null;
}

app.get('/', async (req, res) => {
  try {
    const [featuredCourses] = await pool.query(
      `
        SELECT c.*,
               u.full_name AS instructor_name,
               cat.name AS category_name
        FROM courses c
        LEFT JOIN users u ON c.instructor_id = u.id
        LEFT JOIN categories cat ON c.category_id = cat.id
        WHERE c.status = 'approved'
        ORDER BY c.enrolled_count DESC, c.created_at DESC
        LIMIT 6
      `
    );

    const [[stats]] = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM users WHERE user_type = 'student') AS students,
        (SELECT COUNT(*) FROM users WHERE user_type = 'instructor') AS instructors,
        (SELECT COUNT(*) FROM courses WHERE status = 'approved') AS published_courses
    `);

    res.render('home', {
      pageTitle: 'Home',
      featuredCourses,
      stats
    });
  } catch (err) {
    console.error(err);
    res.status(500).send('Server error');
  }
});

app.get('/register', (req, res) => {
  if (req.session.user) return res.redirect('/');
  res.render('register', { pageTitle: 'Register' });
});

app.post('/register', async (req, res) => {
  try {
    const { username, email, password, full_name, user_type } = req.body;

    if (!username || !email || !password || !full_name || !user_type) {
      req.session.error = 'All fields are required.';
      return res.redirect('/register');
    }

    if (!['student', 'instructor'].includes(user_type)) {
      req.session.error = 'Invalid role selected.';
      return res.redirect('/register');
    }

    if (password.length < 6) {
      req.session.error = 'Password must be at least 6 characters.';
      return res.redirect('/register');
    }

    const [existing] = await pool.query(
      'SELECT id FROM users WHERE email = ? OR username = ? LIMIT 1',
      [email, username]
    );

    if (existing.length > 0) {
      req.session.error = 'Email or username already exists.';
      return res.redirect('/register');
    }

    const hash = await bcrypt.hash(password, 10);

    const [result] = await pool.query(
      `
        INSERT INTO users (username, email, password, full_name, user_type)
        VALUES (?, ?, ?, ?, ?)
      `,
      [username, email, hash, full_name, user_type]
    );

    req.session.user = {
      id: result.insertId,
      username,
      email,
      full_name,
      user_type
    };

    req.session.success = 'Registration successful.';
    return res.redirect(redirectByRole(user_type));
  } catch (err) {
    console.error(err);
    req.session.error = 'Registration failed.';
    return res.redirect('/register');
  }
});

app.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/');
  res.render('login', { pageTitle: 'Login' });
});

app.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      req.session.error = 'Email and password are required.';
      return res.redirect('/login');
    }

    const [users] = await pool.query('SELECT * FROM users WHERE email = ? LIMIT 1', [email]);
    if (users.length === 0) {
      req.session.error = 'Invalid email or password.';
      return res.redirect('/login');
    }

    const user = users[0];
    const ok = await bcrypt.compare(password, user.password);
    if (!ok) {
      req.session.error = 'Invalid email or password.';
      return res.redirect('/login');
    }

    req.session.user = {
      id: user.id,
      username: user.username,
      email: user.email,
      full_name: user.full_name,
      user_type: user.user_type
    };

    req.session.success = 'Login successful.';
    return res.redirect(redirectByRole(user.user_type));
  } catch (err) {
    console.error(err);
    req.session.error = 'Login failed.';
    return res.redirect('/login');
  }
});

app.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/');
  });
});

app.get('/courses', async (req, res) => {
  try {
    const search = (req.query.q || '').trim();
    const category = req.query.category || '';

    const [categories] = await pool.query('SELECT * FROM categories ORDER BY name ASC');

    let sql = `
      SELECT c.*,
             u.full_name AS instructor_name,
             cat.name AS category_name
      FROM courses c
      LEFT JOIN users u ON c.instructor_id = u.id
      LEFT JOIN categories cat ON c.category_id = cat.id
      WHERE c.status = 'approved'
    `;
    const params = [];

    if (search) {
      sql += ` AND (c.title LIKE ? OR c.description LIKE ?)`;
      params.push(`%${search}%`, `%${search}%`);
    }

    if (category) {
      sql += ` AND c.category_id = ?`;
      params.push(category);
    }

    sql += ` ORDER BY c.enrolled_count DESC, c.created_at DESC`;

    const [courses] = await pool.query(sql, params);

    res.render('courses', {
      pageTitle: 'Courses',
      courses,
      categories,
      search,
      category
    });
  } catch (err) {
    console.error(err);
    res.status(500).send('Server error');
  }
});

app.get('/course/:id', async (req, res) => {
  try {
    const course = await getCourseById(req.params.id);
    if (!course) return res.status(404).send('Course not found');

    const user = req.session.user;
    const canViewPrivate =
      user &&
      (user.user_type === 'admin' ||
        (user.user_type === 'instructor' && Number(user.id) === Number(course.instructor_id)));

    if (course.status !== 'approved' && !canViewPrivate) {
      return res.status(404).send('Course not found');
    }

    let isEnrolled = false;
    let isWishlisted = false;
    let progressPercent = 0;

    if (user && user.user_type === 'student') {
      const [enrollRows] = await pool.query(
        'SELECT id FROM enrollments WHERE user_id = ? AND course_id = ? LIMIT 1',
        [user.id, req.params.id]
      );
      isEnrolled = enrollRows.length > 0;

      const [wishRows] = await pool.query(
        'SELECT id FROM wishlists WHERE user_id = ? AND course_id = ? LIMIT 1',
        [user.id, req.params.id]
      );
      isWishlisted = wishRows.length > 0;

      const [progressRows] = await pool.query(
        'SELECT progress_percent FROM course_progress WHERE user_id = ? AND course_id = ? LIMIT 1',
        [user.id, req.params.id]
      );
      if (progressRows.length > 0) progressPercent = progressRows[0].progress_percent;
    }

    res.render('course-detail', {
      pageTitle: course.title,
      course,
      isEnrolled,
      isWishlisted,
      progressPercent
    });
  } catch (err) {
    console.error(err);
    res.status(500).send('Server error');
  }
});

app.post('/course/:id/enroll', requireRole('student'), async (req, res) => {
  try {
    const courseId = req.params.id;
    const course = await getCourseById(courseId);

    if (!course || course.status !== 'approved') {
      req.session.error = 'Course is not available.';
      return res.redirect('/courses');
    }

    const [existing] = await pool.query(
      'SELECT id FROM enrollments WHERE user_id = ? AND course_id = ? LIMIT 1',
      [req.session.user.id, courseId]
    );

    if (existing.length > 0) {
      req.session.error = 'You are already enrolled in this course.';
      return res.redirect(`/course/${courseId}`);
    }

    await pool.query(
      'INSERT INTO enrollments (user_id, course_id) VALUES (?, ?)',
      [req.session.user.id, courseId]
    );

    await pool.query(
      'UPDATE courses SET enrolled_count = enrolled_count + 1 WHERE id = ?',
      [courseId]
    );

    req.session.success = 'Enrollment successful.';
    return res.redirect(`/course/${courseId}`);
  } catch (err) {
    console.error(err);
    req.session.error = 'Enrollment failed.';
    return res.redirect(`/course/${req.params.id}`);
  }
});

app.post('/course/:id/wishlist', requireRole('student'), async (req, res) => {
  try {
    const courseId = req.params.id;
    const course = await getCourseById(courseId);

    if (!course || course.status !== 'approved') {
      req.session.error = 'Course is not available.';
      return res.redirect('/courses');
    }

    const [existing] = await pool.query(
      'SELECT id FROM wishlists WHERE user_id = ? AND course_id = ? LIMIT 1',
      [req.session.user.id, courseId]
    );

    if (existing.length > 0) {
      await pool.query(
        'DELETE FROM wishlists WHERE user_id = ? AND course_id = ?',
        [req.session.user.id, courseId]
      );
      req.session.success = 'Removed from wishlist.';
    } else {
      await pool.query(
        'INSERT INTO wishlists (user_id, course_id) VALUES (?, ?)',
        [req.session.user.id, courseId]
      );
      req.session.success = 'Added to wishlist.';
    }

    return res.redirect(`/course/${courseId}`);
  } catch (err) {
    console.error(err);
    req.session.error = 'Wishlist action failed.';
    return res.redirect(`/course/${req.params.id}`);
  }
});

app.get('/dashboard', requireRole('student'), async (req, res) => {
  try {
    const [courses] = await pool.query(
      `
        SELECT c.*,
               u.full_name AS instructor_name,
               cat.name AS category_name,
               e.enrolled_at,
               IFNULL(cp.progress_percent, 0) AS progress_percent
        FROM enrollments e
        JOIN courses c ON e.course_id = c.id
        LEFT JOIN users u ON c.instructor_id = u.id
        LEFT JOIN categories cat ON c.category_id = cat.id
        LEFT JOIN course_progress cp
               ON cp.user_id = e.user_id AND cp.course_id = e.course_id
        WHERE e.user_id = ?
        ORDER BY e.enrolled_at DESC
      `,
      [req.session.user.id]
    );

    const [[stats]] = await pool.query(
      `
        SELECT
          COUNT(*) AS enrolled_courses
        FROM enrollments
        WHERE user_id = ?
      `,
      [req.session.user.id]
    );

    res.render('dashboard', {
      pageTitle: 'Student Dashboard',
      courses,
      stats
    });
  } catch (err) {
    console.error(err);
    res.status(500).send('Server error');
  }
});

app.post('/dashboard/course/:id/progress', requireRole('student'), async (req, res) => {
  try {
    const progressPercent = Number(req.body.progress_percent);
    const courseId = req.params.id;
    const redirectUrl = req.body.redirect || '/dashboard';

    if (Number.isNaN(progressPercent) || progressPercent < 0 || progressPercent > 100) {
      req.session.error = 'Progress must be between 0 and 100.';
      return res.redirect(redirectUrl);
    }

    const [enrolled] = await pool.query(
      'SELECT id FROM enrollments WHERE user_id = ? AND course_id = ? LIMIT 1',
      [req.session.user.id, courseId]
    );

    if (enrolled.length === 0) {
      req.session.error = 'You are not enrolled in this course.';
      return res.redirect(redirectUrl);
    }

    await pool.query(
      `
        INSERT INTO course_progress (user_id, course_id, progress_percent)
        VALUES (?, ?, ?)
        ON DUPLICATE KEY UPDATE progress_percent = VALUES(progress_percent), updated_at = CURRENT_TIMESTAMP
      `,
      [req.session.user.id, courseId, progressPercent]
    );

    req.session.success = 'Progress updated.';
    return res.redirect(redirectUrl);
  } catch (err) {
    console.error(err);
    req.session.error = 'Could not update progress.';
    return res.redirect(req.body.redirect || '/dashboard');
  }
});

app.get('/wishlist', requireRole('student'), async (req, res) => {
  try {
    const [courses] = await pool.query(
      `
        SELECT c.*,
               u.full_name AS instructor_name,
               cat.name AS category_name,
               w.created_at AS saved_at
        FROM wishlists w
        JOIN courses c ON w.course_id = c.id
        LEFT JOIN users u ON c.instructor_id = u.id
        LEFT JOIN categories cat ON c.category_id = cat.id
        WHERE w.user_id = ?
        ORDER BY w.created_at DESC
      `,
      [req.session.user.id]
    );

    res.render('wishlist', {
      pageTitle: 'Wishlist',
      courses
    });
  } catch (err) {
    console.error(err);
    res.status(500).send('Server error');
  }
});

app.get('/instructor/dashboard', requireRole('instructor'), async (req, res) => {
  try {
    const [courses] = await pool.query(
      `
        SELECT c.*,
               cat.name AS category_name
        FROM courses c
        LEFT JOIN categories cat ON c.category_id = cat.id
        WHERE c.instructor_id = ?
        ORDER BY c.created_at DESC
      `,
      [req.session.user.id]
    );

    const [categories] = await pool.query('SELECT * FROM categories ORDER BY name ASC');

    const [[stats]] = await pool.query(
      `
        SELECT
          COUNT(*) AS total_courses,
          SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved_courses,
          SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_courses
        FROM courses
        WHERE instructor_id = ?
      `,
      [req.session.user.id]
    );

    res.render('instructor-dashboard', {
      pageTitle: 'Instructor Dashboard',
      courses,
      categories,
      stats
    });
  } catch (err) {
    console.error(err);
    res.status(500).send('Server error');
  }
});

app.post('/instructor/courses/create', requireRole('instructor'), async (req, res) => {
  try {
    const { title, description, price, category_id, level, duration_hours, thumbnail_url } = req.body;

    if (!title || !description || price === undefined || !category_id || !level || !duration_hours) {
      req.session.error = 'All course fields are required.';
      return res.redirect('/instructor/dashboard');
    }

    await pool.query(
      `
        INSERT INTO courses
        (title, description, price, instructor_id, category_id, level, duration_hours, thumbnail_url, status, enrolled_count)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0)
      `,
      [
        title,
        description,
        Number(price),
        req.session.user.id,
        Number(category_id),
        level,
        Number(duration_hours),
        thumbnail_url || null
      ]
    );

    req.session.success = 'Course created and sent for admin approval.';
    return res.redirect('/instructor/dashboard');
  } catch (err) {
    console.error(err);
    req.session.error = 'Could not create course.';
    return res.redirect('/instructor/dashboard');
  }
});

app.get('/admin/dashboard', requireRole('admin'), async (req, res) => {
  try {
    const [pendingCourses] = await pool.query(
      `
        SELECT c.*,
               u.full_name AS instructor_name,
               cat.name AS category_name
        FROM courses c
        LEFT JOIN users u ON c.instructor_id = u.id
        LEFT JOIN categories cat ON c.category_id = cat.id
        WHERE c.status = 'pending'
        ORDER BY c.created_at DESC
      `
    );

    const [[stats]] = await pool.query(
      `
        SELECT
          (SELECT COUNT(*) FROM users) AS total_users,
          (SELECT COUNT(*) FROM users WHERE user_type = 'student') AS students,
          (SELECT COUNT(*) FROM users WHERE user_type = 'instructor') AS instructors,
          (SELECT COUNT(*) FROM courses WHERE status = 'approved') AS approved_courses,
          (SELECT COUNT(*) FROM courses WHERE status = 'pending') AS pending_courses,
          (SELECT COUNT(*) FROM enrollments) AS total_enrollments
      `
    );

    res.render('admin-dashboard', {
      pageTitle: 'Admin Dashboard',
      pendingCourses,
      stats
    });
  } catch (err) {
    console.error(err);
    res.status(500).send('Server error');
  }
});

app.post('/admin/course/:id/approve', requireRole('admin'), async (req, res) => {
  try {
    await pool.query('UPDATE courses SET status = ? WHERE id = ?', ['approved', req.params.id]);
    req.session.success = 'Course approved.';
    return res.redirect('/admin/dashboard');
  } catch (err) {
    console.error(err);
    req.session.error = 'Could not approve course.';
    return res.redirect('/admin/dashboard');
  }
});

app.post('/admin/course/:id/reject', requireRole('admin'), async (req, res) => {
  try {
    await pool.query('UPDATE courses SET status = ? WHERE id = ?', ['rejected', req.params.id]);
    req.session.success = 'Course rejected.';
    return res.redirect('/admin/dashboard');
  } catch (err) {
    console.error(err);
    req.session.error = 'Could not reject course.';
    return res.redirect('/admin/dashboard');
  }
});


// Show create course page
app.get('/instructor/create-course', (req, res) => {
    if (!req.session.user || req.session.user.user_type !== 'instructor') {
        return res.redirect('/login');
    }

    res.render('create-course');
});


app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
