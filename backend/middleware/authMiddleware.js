const { admin } = require('../db');

// Small in-memory cache of already verified tokens (valid until the token expires).
// This avoids repeating the same check for every parallel API request from one page load.
const verifiedTokens = new Map();
const MAX_CACHED_TOKENS = 500;

const readCachedToken = (token) => {
  const entry = verifiedTokens.get(token);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    verifiedTokens.delete(token);
    return null;
  }
  return entry.decoded;
};

const writeCachedToken = (token, decoded) => {
  const expiresAt = decoded && decoded.exp ? decoded.exp * 1000 : Date.now() + 5 * 60 * 1000;
  if (verifiedTokens.size >= MAX_CACHED_TOKENS) {
    const firstKey = verifiedTokens.keys().next().value;
    if (firstKey) verifiedTokens.delete(firstKey);
  }
  verifiedTokens.set(token, { decoded, expiresAt });
};

const protect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    try {
      token = req.headers.authorization.split(' ')[1];

      // Decode and verify Firebase token (reuse the result while the token is valid)
      let decodedToken = readCachedToken(token);
      if (!decodedToken) {
        decodedToken = await admin.auth().verifyIdToken(token);
        writeCachedToken(token, decodedToken);
      }

      // Attach user to req (you could also fetch extra user details from Firestore if needed)
      req.user = {
        id: decodedToken.uid,
        email: decodedToken.email
      };

      next();
    } catch (error) {
      console.error('Firebase Auth Error:', error);
      res.status(401).json({ message: 'Not authorized, token failed' });
    }
  } else {
    res.status(401).json({ message: 'Not authorized, no token' });
  }
};

module.exports = { protect };
