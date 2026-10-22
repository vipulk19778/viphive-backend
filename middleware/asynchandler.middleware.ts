import type { NextFunction, Request, RequestHandler, Response } from "express";

type AsyncRouteHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => unknown;

const asyncHandlerMiddlware =
  (fn: AsyncRouteHandler): RequestHandler =>
  (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

export default asyncHandlerMiddlware;
