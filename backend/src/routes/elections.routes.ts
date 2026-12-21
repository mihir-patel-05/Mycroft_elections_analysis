import { Router } from 'express';
import { electionController } from '../controllers/election.controller.js';
import { verifyAdminAuth } from '../controllers/admin.controller.js';
import { cache } from '../utils/v1-http.js';

const router = Router();

// Get state election counts (must come before /states/:state to avoid conflict)
router.get('/states/counts', cache('standard'), (req, res) => electionController.getStateElectionCounts(req, res));

// Get elections for a specific state
router.get('/states/:state', cache('standard'), (req, res) => electionController.getElectionsByState(req, res));

// Get all elections with filters and pagination
router.get('/', cache('standard'), (req, res) => electionController.getElections(req, res));

// Get election by ID
router.get('/:id', cache('standard'), (req, res) => electionController.getElectionById(req, res));

// Generate elections from candidate data
router.post('/generate', verifyAdminAuth, (req, res) => electionController.generateElections(req, res));

// Create a new election
router.post('/', verifyAdminAuth, (req, res) => electionController.createElection(req, res));

// Update an election
router.put('/:id', verifyAdminAuth, (req, res) => electionController.updateElection(req, res));

// Delete an election
router.delete('/:id', verifyAdminAuth, (req, res) => electionController.deleteElection(req, res));

export default router;
