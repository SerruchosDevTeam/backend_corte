import { Request, Response } from 'express';
import { sendSuccess, sendError } from '../lib/apiResponse';
import { prisma } from '../lib/prisma';

export const getHealth = async (req: Request, res: Response) => {
  try {
    // Check DB connection
    await prisma.$queryRaw`SELECT 1`;
    
    return sendSuccess(res, { 
      status: 'OK', 
      database: 'Connected' 
    });
  } catch (error) {
    console.error('Health Check Error:', error);
    return sendError(res, {
      status: 'ERROR',
      database: 'Disconnected',
      message: error instanceof Error ? error.message : 'Unknown database error'
    }, 503);
  }
};
