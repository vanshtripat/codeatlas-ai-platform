// Synthetic examples. The importer reads text only.
const examples={
  express:{
    'README.md':'# Shelf\n\nShelf lets a reading club look up books by identifier through an HTTP API.\n\n## Features\n- Book lookup\n- Missing book responses\n- Request logging\n\n## Setup\n```sh\nnpm install\nnpm start\n```',
    'package.json':'{"scripts":{"start":"node server.js"},"dependencies":{"express":"5","mongoose":"9"}}',
    'server.js':"import express from 'express';\nimport books from './routes/books.js';\nconst app=express();\napp.use('/api',books);\napp.listen(process.env.PORT);",
    'routes/books.js':"import express from 'express';\nimport log from '../middleware/log.js';\nimport {findBook} from '../services/library.js';\nconst router=express.Router();\nrouter.get('/books/:id',log,async(req,res)=>{\n const book=await findBook(req.params.id);\n if(!book) return res.sendStatus(404);\n return res.json(book);\n});\nexport default router;",
    'middleware/log.js':'export default function log(req,res,next){console.log(req.path);next()}',
    'services/library.js':"import Book from '../models/book.js';\nexport function findBook(id){return Book.findById(id)}",
    'models/book.js':"import mongoose from 'mongoose';\nexport default mongoose.model('Book',new mongoose.Schema({title:String}));"
  },
  react:{
    'README.md':'# Reading list\n\nA reading list for readers who want to mark books as finished in their browser.\n\n## Features\n- Display books\n- Mark books as complete\n- Track reading progress',
    'package.json':'{"scripts":{"dev":"vite","build":"vite build"},"dependencies":{"react":"19","react-dom":"19","vite":"8"}}',
    'index.html':'<div id="root"></div><script type="module" src="/src/main.jsx"></script>',
    'src/main.jsx':"import {createRoot} from 'react-dom/client';\nimport App from './App';\nconst root=createRoot(document.getElementById('root'));\nroot.render(<App/>);",
    'src/App.jsx':"import {useState} from 'react';\nimport Book from './components/Book';\nexport default function App(){\n const [done,setDone]=useState(false);\n return <main><Book title='Emma' done={done} onChange={()=>setDone(!done)}/><p>{Number(done)} of 1 finished</p></main>;\n}",
    'src/components/Book.jsx':"export default function Book({title,done,onChange}){\n return <label><input checked={done} onChange={onChange} type='checkbox'/>{title}</label>;\n}"
  }
};
module.exports=examples;
