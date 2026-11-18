const express = require('express');
const router = express.Router();
const educationController = require('../controllers/educationController');
const { auth, requireRole } = require('../middleware/auth');

// All routes require authentication and librarian role
router.use(auth, requireRole('LIBRARIAN'));

/* ============================================================
   Educational Categories
   ============================================================ */
router.get('/educational-categories', educationController.listEducationalCategories);
router.post('/educational-categories', educationController.addEducationalCategory);
router.put('/educational-categories/:id', educationController.updateEducationalCategory);
router.delete('/educational-categories/:id', educationController.deleteEducationalCategory);

/* ============================================================
   Secondary Classes
   ============================================================ */
router.get('/secondary-classes', educationController.listSecondaryClasses);
router.post('/secondary-classes', educationController.addSecondaryClass);
router.put('/secondary-classes/:id', educationController.updateSecondaryClass);
router.delete('/secondary-classes/:id', educationController.deleteSecondaryClass);

/* ============================================================
   Academic Combinations
   ============================================================ */
router.get('/academic-combinations', educationController.listAcademicCombinations);
router.post('/academic-combinations', educationController.addAcademicCombination);
router.put('/academic-combinations/:id', educationController.updateAcademicCombination);
router.delete('/academic-combinations/:id', educationController.deleteAcademicCombination);

/* ============================================================
   Vocational Levels
   ============================================================ */
router.get('/vocational-levels', educationController.listVocationalLevels);
router.post('/vocational-levels', educationController.addVocationalLevel);
router.put('/vocational-levels/:id', educationController.updateVocationalLevel);
router.delete('/vocational-levels/:id', educationController.deleteVocationalLevel);

/* ============================================================
   Vocational Programs
   ============================================================ */
router.get('/vocational-programs', educationController.listVocationalPrograms);
router.post('/vocational-programs', educationController.addVocationalProgram);
router.put('/vocational-programs/:id', educationController.updateVocationalProgram);
router.delete('/vocational-programs/:id', educationController.deleteVocationalProgram);

/* ============================================================
   Student Educational Assignment
   ============================================================ */
router.get('/students/:user_id/education', educationController.getStudentEducationalAssignment);
router.put('/students/:user_id/education', educationController.setStudentEducationalAssignment);
router.delete('/students/:user_id/education', educationController.deleteStudentEducationalAssignment);

module.exports = router;
