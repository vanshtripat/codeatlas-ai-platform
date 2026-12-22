import {Link} from 'react-router-dom';
import {useAuth} from '../context/auth';
export default function LandingPage(){
  const {isAuthenticated}=useAuth();
  return <main className="landing">
    <header className="bar"><strong className="brand">CodeAtlas <span>AI</span></strong>
      <Link className="repo-link" to={isAuthenticated?'/dashboard':'/login'}>{isAuthenticated?'Open workspace':'Sign In'}</Link></header>
    <section><h1>Understand code and improve the way you write it.</h1>
      <p>Review a snippet or explore a public GitHub repository. Follow imports, trace request handlers and check answers against the original lines.</p>
      <Link className="action primary" to={isAuthenticated?'/dashboard':'/register'}>{isAuthenticated?'Go to Home':'Create Account'}</Link>
    </section>
    <div className="paths"><article><h2>Review code</h2><p>See issues in priority order and learn why a change could help.</p></article>
    <article><h2>Explore architecture</h2><p>Find where an application starts and what depends on each file.</p></article>
    <article><h2>Ask about source</h2><p>Read cited excerpts, even when AI answers are unavailable.</p></article></div>
  </main>;
}
