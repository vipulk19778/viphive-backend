import type { Response } from "express";

interface SuccessOptions {
  statusCode?: number;
  message?: string;
  data?: unknown;
  meta?: unknown;
}

interface ErrorOptions {
  statusCode?: number;
  message?: string;
  errors?: unknown;
}

const successResponse = (
  res: Response,
  { statusCode = 200, message = "Success", data = null, meta = null }: SuccessOptions = {},
) => {
  return res.status(statusCode).json({
    success: true,
    message,
    data,
    ...(meta ? { meta } : {}),
  });
};

const errorResponse = (
  res: Response,
  { statusCode = 500, message = "Something went wrong", errors = null }: ErrorOptions,
) => {
  return res.status(statusCode).json({
    success: false,
    message,
    ...(errors ? { errors } : {}),
  });
};

export {
  successResponse,
  errorResponse,
};
