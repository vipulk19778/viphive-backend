import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { ObjectSchema } from "joi";
import ApiError from "../errors/api-error";

const validationMiddleware = (
  schema: ObjectSchema,
  property: "body" | "query" | "params" = "body",
): RequestHandler => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const requestData = req[property] ?? {};

    const { error, value } = schema.validate(requestData, {
      abortEarly: false, // return all errors
      stripUnknown: true, // remove unknown fields
    });

    if (error) {
      const validationError = new ApiError(
        400,
        "Validation failed.",
        error.details.map((err: any) => ({
          field: err.path.join("."),
          message: err.message,
        })),
      );

      return next(validationError); // pass the error to the global error handler
    }

    req[property] = value;

    next();
  };
};

export default validationMiddleware;
