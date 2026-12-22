'use strict';

const analysisJobService = require('./analysisJobService');

/**
 * Validates AI result structure before saving.
 */
const validateAiStructure = (result, sourceCode) => {
  if (!result || typeof result !== 'object') throw new Error('Invalid AI response structure');
  if (JSON.stringify(result).length>50000 || result.issues?.length>50) throw new Error('Review too large');
  const score=result.overallScore;
  if (typeof result.summary !== 'string' || !result.summary.trim()) {
    throw new Error('Invalid summary');
  }
  if (!Array.isArray(result.strengths) || !Array.isArray(result.issues) || !Array.isArray(result.learningPoints)) {
    throw new Error('Missing or malformed result arrays');
  }

  const allowedCategories = ['bug', 'security', 'performance', 'code_quality', 'style', 'maintainability'];
  const allowedSeverities = ['critical', 'high', 'medium', 'low', 'info'];
  const totalLines = sourceCode ? sourceCode.split('\n').length : 1;

  const cleanIssues = [];
  for (const issue of result.issues) {
    if (typeof issue.title !== 'string' || !issue.title.trim()) throw new Error('Invalid issue title');
    if (!allowedCategories.includes(issue.category)) throw new Error(`Invalid issue category: ${issue.category}`);
    if (!allowedSeverities.includes(issue.severity)) throw new Error(`Invalid issue severity: ${issue.severity}`);
    if (typeof issue.explanation !== 'string' || !issue.explanation.trim()) throw new Error('Invalid issue explanation');
    if (typeof issue.whyItMatters !== 'string' || !issue.whyItMatters.trim()) throw new Error('Invalid issue whyItMatters');
    if (typeof issue.suggestion !== 'string' || !issue.suggestion.trim()) throw new Error('Invalid issue suggestion');
    if (issue.suggestedCode !== undefined && typeof issue.suggestedCode !== 'string') throw new Error('Invalid suggestedCode');

    const {lineStart,lineEnd}=issue;
    if(!Number.isSafeInteger(lineStart)||!Number.isSafeInteger(lineEnd)||
      lineStart<1||lineEnd<lineStart||lineEnd>totalLines) continue;

    cleanIssues.push({
      title: issue.title,
      category: issue.category,
      severity: issue.severity,
      lineStart,
      lineEnd,
      explanation: issue.explanation,
      whyItMatters: issue.whyItMatters,
      suggestion: issue.suggestion,
      suggestedCode: issue.suggestedCode
    });
  }

  if(result.issues.length && !cleanIssues.length) throw new Error('No supported issues');
  return {
    partial:cleanIssues.length!==result.issues.length,
    overallScore:Number.isInteger(score)&&score>=0&&score<=100?score:undefined,
    summary: result.summary,
    strengths: result.strengths.filter((s) => typeof s === 'string'),
    issues: cleanIssues,
    learningPoints: result.learningPoints.filter((s) => typeof s === 'string')
  };
};

// An interrupted request may already have been billed. Expire it without replay.
let timer;
async function processNextDueJob() {
  const expired=await analysisJobService.resetStaleProcessingJobs();
  return Boolean(expired?.modifiedCount);
}
async function startRecoveryWorker(){
  if(timer) return;
  await processNextDueJob();
  timer=setInterval(processNextDueJob,30000);
}
async function stopRecoveryWorker(){
  clearInterval(timer);
  timer=null;
}
module.exports={startRecoveryWorker,stopRecoveryWorker,processNextDueJob,validateAiStructure};
