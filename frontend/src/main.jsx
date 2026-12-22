import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

import './design.css';
document.documentElement.dataset.theme=localStorage.getItem('atlas-theme')==='dark'?'dark':'light';
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
