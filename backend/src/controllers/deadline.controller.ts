import { Request, Response } from 'express';
import { prisma } from '../config/database.js';
import { z } from 'zod';
import { STATE_FIPS_TO_POSTAL } from '../services/census/census-client.js';
import { parseCalendarDate } from '../utils/calendar-date.js';
import { logError } from '../utils/safe-error.js';

const PLACES = new Set([...Object.values(STATE_FIPS_TO_POSTAL), 'GU', 'VI', 'AS', 'MP', 'ALL']);

/** A real day between 2024 and 2040: anything else in this list is a typing mistake. */
const day = z.string().regex(/^20(2[4-9]|3\d|40)-\d{2}-\d{2}$/, 'use YYYY-MM-DD, from 2024 to 2040').refine((value) => {
  try {
    return Boolean(parseCalendarDate(value));
  } catch {
    return false;
  }
}, 'there is no such day');
// Postgres refuses a NUL character.
const text = (max: number) => z.string().trim().max(max).refine((value) => !value.includes('\0'), 'has a character that can not be stored');

export const deadlineBody = z.object({
  title: text(200).min(1),
  date: day,
  type: z.enum(['registration', 'election', 'other']),
  states: z.array(z.string().refine((state) => PLACES.has(state), 'is not a state code or ALL')).min(1).max(60),
  description: text(2000).nullish(),
  urgent: z.boolean().optional(),
  isActive: z.boolean().optional(),
}).strict();

const explain = (error: z.ZodError) => error.issues.map(({ path, message }) => (path.length ? `${path.join('.')}: ${message}` : message)).join('; ');

export class DeadlineController {
  /**
   * GET /api/deadlines
   * Public endpoint - Get all active upcoming deadlines
   */
  async getPublicDeadlines(req: Request, res: Response): Promise<void> {
    try {
      const deadlines = await prisma.deadline.findMany({
        where: {
          isActive: true,
          date: {
            gte: new Date(), // Only future deadlines
          },
        },
        orderBy: {
          date: 'asc',
        },
      });

      res.json({
        deadlines: deadlines.map((d) => ({
          id: d.id,
          title: d.title,
          date: d.date,
          type: d.type,
          states: d.states,
          description: d.description,
          urgent: d.urgent,
        })),
      });
    } catch (error: any) {
      logError('Error fetching public deadlines:', error);
      res.status(500).json({ error: 'Failed to fetch deadlines' });
    }
  }

  /**
   * GET /api/admin/deadlines
   * Admin endpoint - Get all deadlines (including inactive and past)
   */
  async getAllDeadlines(req: Request, res: Response): Promise<void> {
    try {
      const deadlines = await prisma.deadline.findMany({
        orderBy: {
          date: 'asc',
        },
      });

      res.json({
        deadlines: deadlines.map((d) => ({
          id: d.id,
          title: d.title,
          date: d.date,
          type: d.type,
          states: d.states,
          description: d.description,
          urgent: d.urgent,
          isActive: d.isActive,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
        })),
      });
    } catch (error: any) {
      logError('Error fetching all deadlines:', error);
      res.status(500).json({ error: 'Failed to fetch deadlines' });
    }
  }

  /**
   * POST /api/admin/deadlines
   * Create a new deadline
   */
  async createDeadline(req: Request, res: Response): Promise<void> {
    try {
      const body = deadlineBody.safeParse(req.body);
      if (!body.success) {
        res.status(400).json({ error: explain(body.error) });
        return;
      }
      const { title, date, type, states, description, urgent, isActive } = body.data;

      const deadline = await prisma.deadline.create({
        data: {
          title,
          date: parseCalendarDate(date),
          type,
          states,
          description: description || null,
          urgent: urgent || false,
          isActive: isActive !== undefined ? isActive : true,
        },
      });

      res.status(201).json({
        message: 'Deadline created successfully',
        deadline: {
          id: deadline.id,
          title: deadline.title,
          date: deadline.date,
          type: deadline.type,
          states: deadline.states,
          description: deadline.description,
          urgent: deadline.urgent,
          isActive: deadline.isActive,
          createdAt: deadline.createdAt,
          updatedAt: deadline.updatedAt,
        },
      });
    } catch (error: any) {
      logError('Error creating deadline:', error);
      res.status(500).json({ error: 'Failed to create deadline' });
    }
  }

  /**
   * PUT /api/admin/deadlines/:id
   * Update an existing deadline
   */
  async updateDeadline(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const body = deadlineBody.partial().safeParse(req.body);
      if (!body.success) {
        res.status(400).json({ error: explain(body.error) });
        return;
      }
      const { title, date, type, states, description, urgent, isActive } = body.data;

      // Check if deadline exists
      const existing = await prisma.deadline.findUnique({
        where: { id },
      });

      if (!existing) {
        res.status(404).json({ error: 'Deadline not found' });
        return;
      }

      const deadline = await prisma.deadline.update({
        where: { id },
        data: {
          ...(title !== undefined && { title }),
          ...(date !== undefined && { date: parseCalendarDate(date) }),
          ...(type !== undefined && { type }),
          ...(states !== undefined && { states }),
          ...(description !== undefined && { description }),
          ...(urgent !== undefined && { urgent }),
          ...(isActive !== undefined && { isActive }),
        },
      });

      res.json({
        message: 'Deadline updated successfully',
        deadline: {
          id: deadline.id,
          title: deadline.title,
          date: deadline.date,
          type: deadline.type,
          states: deadline.states,
          description: deadline.description,
          urgent: deadline.urgent,
          isActive: deadline.isActive,
          createdAt: deadline.createdAt,
          updatedAt: deadline.updatedAt,
        },
      });
    } catch (error: any) {
      logError('Error updating deadline:', error);
      res.status(500).json({ error: 'Failed to update deadline' });
    }
  }

  /**
   * DELETE /api/admin/deadlines/:id
   * Delete a deadline
   */
  async deleteDeadline(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;

      // Check if deadline exists
      const existing = await prisma.deadline.findUnique({
        where: { id },
      });

      if (!existing) {
        res.status(404).json({ error: 'Deadline not found' });
        return;
      }

      await prisma.deadline.delete({
        where: { id },
      });

      res.json({ message: 'Deadline deleted successfully' });
    } catch (error: any) {
      logError('Error deleting deadline:', error);
      res.status(500).json({ error: 'Failed to delete deadline' });
    }
  }
}

export const deadlineController = new DeadlineController();
