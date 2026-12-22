import {useEffect,useState} from 'react';
import {AuthContext} from './auth';
import {session,endSession,allowBackup} from '../services/api';

export const AuthProvider = ({children}) => {
  const [user,setUser]=useState(null);
  const [loading,setLoading]=useState(true);
  const [notice,setNotice]=useState('');

  useEffect(()=>{
    localStorage.removeItem('auth_token');
    localStorage.removeItem('auth_user');
    const controller=new AbortController();
    const clear=()=>{allowBackup(null);setUser(null)};
    const changed=e=>{if(e.key==='atlas-session')clear()};
    window.addEventListener('storage',changed);
    window.addEventListener('session-expired',clear);
    session(controller.signal).then(data=>{
      if(!controller.signal.aborted)setUser(data.user);
    }).catch(()=>{}).finally(()=>{
      if(!controller.signal.aborted)setLoading(false);
    });
    return ()=>{
      controller.abort();
      window.removeEventListener('storage',changed);
      window.removeEventListener('session-expired',clear);
    };
  },[]);
  function login(account){
    allowBackup(null);
    setUser(account);
    localStorage.setItem('atlas-session',String(Date.now()));
  }
  async function logout(){
    // Unmount protected views and cancel pending queries before the cookie clears.
    setLoading(true);
    allowBackup(null);
    try{
      await endSession();
      setNotice('');
      login(null);
    }catch{setNotice('Could not sign out. Check your connection and try Log out again.')}
    finally{setLoading(false)}
  }
  if(loading)return <p role="status">Checking your session…</p>;
  return <AuthContext.Provider value={{user,token:user?.id,isAuthenticated:!!user,loading,setLoading,login,logout}}>
    {notice && <p role="alert">{notice}</p>}
    {children}
  </AuthContext.Provider>;
};
