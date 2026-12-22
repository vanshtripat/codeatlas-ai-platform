const express = require('express');
const router = express.Router();
const { getHealthStatus } = require('../controllers/healthController');

router.get('/health', getHealthStatus);

router.get('/ready',(_,res)=>{
  const ready=require('mongoose').connection.readyState===1;
  res.status(ready?200:503).json({ready});
});

module.exports = router;
