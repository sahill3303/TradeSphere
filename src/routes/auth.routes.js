import express from "express";
import {
    registerAdmin,
    loginAdmin,
    getMe,
    updatePreferences,
    changePassword,
    updateProfile,
    updateTemporaryPassword,
    getSecurityOverview,
    logoutCurrentSession,
    logoutOtherDevices,
    deactivateAccount
} from "../controllers/auth.controller.js";
import { verifyToken } from "../middleware/auth.middleware.js";

const router = express.Router();

router.post("/login", loginAdmin);
router.post("/register", registerAdmin);
router.get("/me", verifyToken, getMe);
router.get("/security-overview", verifyToken, getSecurityOverview);
router.post("/logout", verifyToken, logoutCurrentSession);
router.post("/logout-other-devices", verifyToken, logoutOtherDevices);
router.post("/deactivate", verifyToken, deactivateAccount);
router.put("/preferences", verifyToken, updatePreferences);
router.put("/profile", verifyToken, updateProfile);
router.put("/change-password", verifyToken, changePassword);
router.put("/update-temporary-password", verifyToken, updateTemporaryPassword);

export default router;