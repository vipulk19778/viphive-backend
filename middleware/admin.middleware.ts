import type { NextFunction, Request, Response } from "express";
import ApiError from "../errors/api-error";

const adminMiddleware = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user || req.user.role !== "admin") {
    throw new ApiError(403, "Access denied. Admin privileges required.");
  }

  next();
};

export default adminMiddleware;
