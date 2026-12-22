// Export only report text. Keep source, prompts and suggested code out of downloads.
function safe(text){
  return text.split('\n').map(line=>/password\s*[:=]|secret\s*[:=]|token\s*[:=]|api[_-]?key\s*[:=]|bearer\s|private key|AIza[\w-]{20}|gh[pousr]_|github_pat_|gsk_|sk-[\w-]{16}|:\/\/[^/\s]+:[^/\s]+@/i.test(line)?
    '[Sensitive text removed]':line.replaceAll('<','&lt;').replaceAll('[','\\[')).join('\n');
}
export default function Export({text,review}) {
  const r=review?.aiResult;
  const content=safe(text||['# Code review',review.language+' · '+review.focus+' · '+(r.analyzedAt||review.createdAt),
    r.provider==='local'?'Basic analysis generated from source structure.':'Scope · submitted snippet only. AI can miss issues.',r.summary,'Strengths',...r.strengths,
    ...r.issues.flatMap(i=>['## '+i.severity+' · '+i.title+' · L'+i.lineStart+'–'+i.lineEnd,i.explanation,i.whyItMatters,i.suggestion]),
    '## Learning points',...r.learningPoints].join('\n\n'));
  function download(){
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([content],{type:'text/markdown'}));
    a.download='codeatlas-report.md';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  function print(){
    const pre=document.createElement('pre');
    pre.id='print-report';pre.textContent=content;
    document.body.append(pre);
    try {window.print()} finally {pre.remove()}
  }
  return <div className="actions"><button className="action" onClick={download}>Download Markdown</button>
    <button className="action" onClick={print}>Print / Save PDF</button></div>;
}
