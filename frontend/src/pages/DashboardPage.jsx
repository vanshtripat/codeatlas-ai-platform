import {useState,useEffect} from 'react';
import {Link} from 'react-router-dom';
import {useAuth} from '../context/auth';
import {getDashboardStats} from '../services/api';
import {RepositoryActivity} from './RepositoriesPage';
export default function DashboardPage(){
  const {token,user}=useAuth();
  const [stats,set]=useState();
  const [version,reload]=useState(0);
  useEffect(()=>{
    let active=true;
    getDashboardStats(token).then(r=>{if(active)set(r.stats)}).catch(()=>{if(active)set(null)});
    return ()=>{active=false};
  },[token,version]);
  return <main className="repos home"><p>Welcome, {user.name}</p>
    <h1>What would you like to do?</h1>
    <div className="paths">
      <Link to="/review/new"><h2>Review Code <span>→</span></h2><p>Paste code to identify issues and learn how to improve it.</p></Link>
      <Link to="/repositories"><h2>Explore a Repository <span>→</span></h2><p>Import a public GitHub repository to understand its structure.</p></Link>
    </div>
    <RepositoryActivity/>
    <section><div className="bar"><h2>Recent reviews</h2><Link to="/reviews" className="repo-link">View history →</Link></div>
      {stats===null?<button className="action" onClick={()=>reload(v=>v+1)}>Retry loading reviews</button>:!stats?'Loading…':!stats.totalReviews?<p>Your saved drafts and completed reviews will appear here.</p>:<>
        {stats.recentReviews.map(r=><div key={r.id} className="repo-entry">
          <Link className="repo-link" to={'/review/'+r.id}>{r.language} · {r.focus.replace('_',' ')}</Link>
          <p>{new Date(r.createdAt).toLocaleDateString()}</p>
          <Link className="repo-link" to={'/review/'+r.id}>{r.isAnalyzed?(r.score==null?'Reviewed · ':r.score+'/100 · ')+r.issueCount+' issues':'Continue draft'}</Link>
        </div>)}
        <details><summary>Review statistics</summary>
          <p>{stats.totalReviews} saved · {stats.analyzedReviews} analyzed · {stats.unanalyzedReviews} awaiting analysis</p>
          <p>Mean score {stats.averageScore??'unavailable'} · Most used language {stats.mostUsedLanguage} · Frequent issue {stats.mostCommonCategory||'none detected'}</p>
        </details></>}
    </section>
  </main>;
}
