import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {useAuth} from '../context/auth';
import {getReviews,repositoryRequest} from '../services/api';

export function Reports(){
  const {token}=useAuth();
  const [items,set]=useState();
  const [page,go]=useState(1);
  useEffect(()=>{
    let active=true;
    Promise.all([getReviews(token,page,'reports'),repositoryRequest(token,'','GET')]).then(([a,b])=>{
      if(active)set({pages:a.totalPages,reviews:a.reviews.filter(r=>r.aiResult),repos:b.repositories.filter(r=>r.lastImportedAt)});
    }).catch(()=>{if(active)set(null)});
    return ()=>{active=false};
  },[token,page]);
  return <main className="repos home"><h1>Reports</h1><p>Open a report to download Markdown or print a PDF.</p>
    {!items?items===null?'Unable to load reports. Refresh to try again.':'Loading reports…':<>
      <section><h2>Repository health and multi-file reviews</h2>
        {!items.repos.length&&<Link className="repo-link" to="/repositories">Import a repository</Link>}
        {items.repos.map(r=><Link className="repo-entry repo-link" key={r._id} to={'/repositories/'+r._id+'?tab=Code+Health'}>{r.fullName} →</Link>)}
      </section>
      <section><h2>Code reviews</h2>
        {items.pages>1&&<div className="actions"><button className="action" disabled={page<=1} onClick={()=>go(page-1)}>Previous</button>
          Page {page} of {items.pages}<button className="action" disabled={page>=items.pages} onClick={()=>go(page+1)}>Next</button></div>}
        {!items.reviews.length&&<Link className="repo-link" to="/review/new">Start your first review</Link>}
        {items.reviews.map(r=><Link className="repo-entry repo-link" key={r.id} to={'/review/'+r.id}>{r.language} · {r.focus} · {new Date(r.createdAt).toLocaleString()}</Link>)}
      </section></>}
  </main>;
}

export function Guide(){
  return <main className="repos home"><h1>Help &amp; Guide</h1>
    {[
      ['Review a snippet','Choose a language and focus, then paste code. Save Draft stores the snippet without analysis. Analyze saves it and starts a review. Open Review History to continue a draft.'],
      ['Explore a repository','Enter a public GitHub URL under Repositories. Partial indexing means some files were skipped because of limits, file type or safety filters. Look in Files for skip reasons. An entry point is where an application starts running.'],
      ['Follow dependencies','An arrow points from a file to a dependency it uses. Incoming means imported by another file. Change impact finds files that might be affected by an edit. Open Workflows to follow a request, startup sequence or function one step at a time. The diagrams come from indexed files and never run repository code.'],
      ['Ask a question','Choose Ask about this file to give the question a focus. A source reference opens the original lines. Lexical matches can be unrelated. Check them before using an answer.'],
      ['Understand findings','Open Code Health for static observations and saved multi-file reports. Severity indicates review priority. Test suggestions before applying them. Neither AI nor static checks prove correctness or security.'],
      ['When AI is unavailable','Overview, Architecture and Workflows work locally. Browse files, search using Ask CodeAtlas, inspect dependencies and export static health while waiting.'],
      ['Sharing code','Drafts and imports are stored on the server. AI actions may send code, questions and recent context to Gemini. AI sharing in the menu lets you allow Groq for new requests and their retries. Turning it off cannot withdraw submitted jobs. Keep secrets out of code and questions.']
    ].map(([title,body])=><section key={title}><h2>{title}</h2><p>{body}</p></section>)}
  </main>;
}
