function requireAuth(req, res, next) {
  if (!req.session.user) {
    req.session.error = 'Please log in first.';
    return res.redirect('/login');
  }
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session.user) {
      req.session.error = 'Please log in first.';
      return res.redirect('/login');
    }

    if (!roles.includes(req.session.user.user_type)) {
      req.session.error = 'You do not have permission to access that page.';
      return res.redirect('/');
    }

    next();
  };
}

module.exports = {
  requireAuth,
  requireRole
};