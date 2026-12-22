import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { API_BASE_URL } from '../services/api'
import { useAuth } from '../context/auth'

export default function Upload(){
  const [file,setFile]=useState()
  const [xhr,setRequest]=useState()
  const [status,setStatus]=useState('')
  const navigate=useNavigate()
  const {token}=useAuth()
  function choose(f){
    if(xhr)return
    const ok=f?.size && /\.zip$/i.test(f.name)
    setFile(ok?f:null)
    setStatus(ok?'':'Choose a nonempty ZIP file.')
  }
  function send(){
    const request=new XMLHttpRequest()
    request.open('POST',API_BASE_URL+'/repositories/upload?name='+encodeURIComponent(file.name))
    request.withCredentials=true
    request.setRequestHeader('X-Account',token)
    request.setRequestHeader('Content-Type','application/zip')
    request.responseType='json'
    request.upload.onprogress=e=>setStatus(e.loaded===e.total?'Indexing source and building documentation…':e.loaded+' bytes uploaded')
    request.onload=()=>request.response?.id?navigate('/repositories/'+request.response.id):setStatus(request.response?.message||'Upload failed. Check the ZIP size.')
    request.onerror=()=>setStatus('Connection lost. Check your repository list before retrying.')
    request.onabort=()=>setStatus('Upload stopped. Processing may finish if the server received the ZIP.')
    request.onloadend=()=>setRequest(null)
    setRequest(request)
    request.send(file)
  }
  return <section className="zip-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();choose(e.dataTransfer.files[0])}}>
    <h2>Upload ZIP</h2>
    <p>Drop a repository here or browse files. Selected source is saved to your account. No GitHub or external AI requests.</p>
    <div className="actions"><input type="file" aria-label="Browse files" disabled={!!xhr} accept=".zip" onChange={e=>choose(e.target.files[0])}/>
    {file&&<span>{file.name}</span>}
    {xhr?<button className="action" onClick={()=>xhr.abort()}>Cancel upload</button>:<button className="action" disabled={!file} onClick={send}>Explore Repository</button>}</div>
    <div role="status">{status}</div>
  </section>
}
