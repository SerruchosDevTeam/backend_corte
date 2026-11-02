import { Request, Response } from 'express';
import { sendSuccess, sendError } from '../lib/apiResponse';
import { checkHealth } from '../services/health.service';

export const getHealth = async (_req: Request, res: Response) => {
  try {
    return sendSuccess(res, await checkHealth());
  } catch (error) {
    console.error('Health Check Error:', error);
    return sendError(res, {
      status: 'ERROR',
      database: 'Disconnected',
      message: error instanceof Error ? error.message : 'Unknown database error'
    }, 503);
  }
};
