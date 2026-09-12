import { Response } from 'express';

export interface StandardResponse<T = any> {
  success: boolean;
  data?: T;
  error?: any;
  timestamp: string;
}

export const sendResponse = <T>(res: Response, statusCode: number, success: boolean, data?: T, error?: any) => {
  const response: StandardResponse<T> = {
    success,
    timestamp: new Date().toISOString()
  };
  if (data !== undefined) response.data = data;
  if (error !== undefined) response.error = error;
  
  return res.status(statusCode).json(response);
};

export const sendSuccess = <T>(res: Response, data: T, statusCode = 200) => {
  return sendResponse(res, statusCode, true, data);
};

export const sendError = (res: Response, error: any, statusCode = 400) => {
  return sendResponse(res, statusCode, false, undefined, error);
};
