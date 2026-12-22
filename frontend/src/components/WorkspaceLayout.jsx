import { Link, NavLink, Outlet, useMatch } from 'react-router-dom';
import { useAuth } from '../context/auth';
import './workspace.css';
import {useState} from 'react';
import {allowBackup} from '../services/api';

const links = [
  ['/dashboard', 'Home', 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],
  ['/review/new', 'Code Review', 'M5 12h14 M12 5v14'],
  ['/repositories', 'Repositories', 'M5 19V5q0-2 2-2h12v18H7a2 2 0 0 0 0 4h12 M9 7h6'],
  ['/reviews', 'Review History', 'M4 10a8 8 0 1 1 1 7 M4 5v5h5 M12 7v5l3 2'],
  ['/reports','Reports','M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h4'],
  ['/guide','Help','M3 4h7l2 2 2-2h7v16h-7l-2 1-2-1H3z M12 6v15']
];
export default function WorkspaceLayout() {
  const {user,token,logout}=useAuth();
  const [menu,setMenu]=useState(false);
  const [backup,setBackup]=useState(false);
  const [dark,setDark]=useState(document.documentElement.dataset.theme==='dark');
  function theme(){
    const next=dark?'light':'dark';
    document.documentElement.dataset.theme=next;
    localStorage.setItem('atlas-theme',next);setDark(!dark);
  }
  const detail = useMatch('/review/:id');
  return <div className="workspace">
    <aside className="rail">
      <Link className="brand" to="/dashboard">CodeAtlas <span>AI</span></Link>
      <button className="mobile action" aria-expanded={menu} onClick={()=>setMenu(!menu)}>Menu</button>
      <div className={'rail-body '+(menu?'opened':'')}>
      <nav aria-label="Workspace">
        {links.map(([url,label,path]) => <NavLink onClick={()=>setMenu(false)} key={url} to={url}
          className={({isActive}) => isActive || (url === '/reviews' && detail && detail.params.id !== 'new') ? 'current' : ''}>
          <svg width="17" height="17" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d={path}/></svg>
          {label}
        </NavLink>)}
      </nav>
      <div className="account">
        <button onClick={theme}>{dark?'Light':'Dark'} theme</button>
        <details open={backup}><summary>AI sharing{backup?' · Groq on':''}</summary>
          <p>Analysis sends code and questions to Gemini. For new requests in this tab, including retries, you can also permit Groq if Gemini is unavailable. Resets on reload.</p>
          <label><input type="checkbox" checked={backup} onChange={e=>{setBackup(e.target.checked);allowBackup(e.target.checked?token:null)}}/> Allow Groq backup</label>
        </details><strong>{user.name}</strong><div>{user.email}</div>
        <button onClick={()=>{allowBackup(null);logout()}}>Log out</button></div>
      </div>
    </aside>
    <div className="desk"><Outlet/></div>
  </div>;
}
