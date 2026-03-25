const bcrypt = require('bcrypt');
const pool = require('../config/db');

async function getUserByEmail(email) {
  const [rows] = await pool.query('SELECT * FROM users WHERE email = ? LIMIT 1', [email]);
  return rows[0] || null;
}

async function ensureUser({ username, email, password, full_name, user_type }) {
  const existing = await getUserByEmail(email);
  if (existing) return existing.id;

  const hash = await bcrypt.hash(password, 10);
  const [result] = await pool.query(
    `INSERT INTO users (username, email, password, full_name, user_type)
     VALUES (?, ?, ?, ?, ?)`,
    [username, email, hash, full_name, user_type]
  );
  return result.insertId;
}

async function ensureCourse({ title, description, price, instructor_id, category_id, level, duration_hours, thumbnail_url, status }) {
  const [existing] = await pool.query('SELECT id FROM courses WHERE title = ? LIMIT 1', [title]);
  if (existing.length > 0) return existing[0].id;

  const [result] = await pool.query(
    `INSERT INTO courses
     (title, description, price, instructor_id, category_id, level, duration_hours, thumbnail_url, status, enrolled_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [title, description, price, instructor_id, category_id, level, duration_hours, thumbnail_url, status]
  );
  return result.insertId;
}

async function main() {
  try {
    const adminId = await ensureUser({
      username: 'admin',
      email: 'admin@example.com',
      password: 'Admin@123',
      full_name: 'Site Admin',
      user_type: 'admin'
    });

    const instructorId = await ensureUser({
      username: 'instructor1',
      email: 'instructor@example.com',
      password: 'Instructor@123',
      full_name: 'Aarav Sharma',
      user_type: 'instructor'
    });

    const studentId = await ensureUser({
      username: 'student1',
      email: 'student@example.com',
      password: 'Student@123',
      full_name: 'Meera Patel',
      user_type: 'student'
    });

    const [categories] = await pool.query('SELECT * FROM categories');
    const webDev = categories.find(c => c.name === 'Web Development')?.id;
    const design = categories.find(c => c.name === 'UI/UX Design')?.id;
    const business = categories.find(c => c.name === 'Business')?.id;

    await ensureCourse({
      title: 'Full Stack Web Development Bootcamp',
      description: 'Build modern full-stack apps using HTML, CSS, JavaScript, Node.js, Express, MySQL, and EJS. Real projects, real practice.',
      price: 999,
      instructor_id: instructorId,
      category_id: webDev,
      level: 'Beginner',
      duration_hours: 40,
      thumbnail_url: 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&w=1200&q=80',
      status: 'approved'
    });

    await ensureCourse({
      title: 'UI/UX Design Fundamentals',
      description: 'Learn to design clean interfaces, wireframes, and user flows that actually make products feel premium.',
      price: 799,
      instructor_id: instructorId,
      category_id: design,
      level: 'Beginner',
      duration_hours: 24,
      thumbnail_url: 'https://images.unsplash.com/photo-1498050108023-c5249f4df085?auto=format&fit=crop&w=1200&q=80',
      status: 'approved'
    });

    await ensureCourse({
      title: 'Startup Business Mastery',
      description: 'Learn product thinking, monetization, marketing, and operations for digital businesses.',
      price: 1499,
      instructor_id: instructorId,
      category_id: business,
      level: 'Intermediate',
      duration_hours: 30,
      thumbnail_url: 'https://images.unsplash.com/photo-1552664730-d307ca884978?auto=format&fit=crop&w=1200&q=80',
      status: 'pending'
    });

    console.log('Seed completed.');
    console.log('Admin login: admin@example.com / Admin@123');
    console.log('Instructor login: instructor@example.com / Instructor@123');
    console.log('Student login: student@example.com / Student@123');
    console.log(`Admin user id: ${adminId}, instructor id: ${instructorId}, student id: ${studentId}`);
    process.exit(0);
  } catch (err) {
    console.error('Seed failed:', err);
    process.exit(1);
  }
}

main();