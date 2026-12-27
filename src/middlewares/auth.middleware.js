import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { fromNodeHeaders } from "better-auth/node";
import { getDB } from "../config/db.js";
import { getAuth } from "../config/auth.js";

const findUserById = async (userId) => {
  const db = getDB();
  const usersCollection = db.collection("user");

  let user = await usersCollection.findOne({ id: userId });
  if (!user && ObjectId.isValid(userId)) {
    user = await usersCollection.findOne({ _id: new ObjectId(userId) });
  }
  return user;
};

// Verify JWT token OR Better Auth session
export const verifyAuth = async (req, res, next) => {
  try {
    let userId = null;

    // 1. Check Authorization Bearer JWT
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      userId = decoded.userId;
    }

    // 2. Fallback: Check Better Auth session cookie
    if (!userId) {
      const auth = await getAuth();
      const session = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
      });
      if (session?.user?.id) {
        userId = session.user.id;
      }
    }

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: Please sign in first",
      });
    }

    const user = await findUserById(userId);
    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: User account not found",
      });
    }

    if (user.isBlocked) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: Your account has been blocked by admin",
      });
    }

    req.user = {
      id: user.id || user._id.toString(),
      name: user.name,
      email: user.email,
      image: user.image || "",
      role: user.role || "customer",
      businessName: user.businessName || "",
      subscriptionPlan: user.subscriptionPlan || "free",
      subscriptionExpiresAt: user.subscriptionExpiresAt || null,
      isBlocked: Boolean(user.isBlocked),
    };

    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized: Invalid or expired token",
    });
  }
};

// Role-based access control middleware
export const verifyRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized",
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Forbidden: Only ${allowedRoles.join(" or ")} can access this resource`,
      });
    }

    next();
  };
};