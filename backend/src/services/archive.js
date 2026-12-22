const yauzl = require('yauzl');
const {createHash} = require('node:crypto');
const {crc32} = require('node:zlib');
const {isUtf8} = require('node:buffer');
const {promisify} = require('node:util');
const {limits, ImportError, selectFiles, sensitive} = require('./githubService');

async function download(fullName, revision, request, config) {
  try {
    const url = 'https://codeload.github.com/'+fullName+'/zip/'+revision;
    const response = await request(url,{redirect:'error',signal:AbortSignal.timeout(config.timeout)});
    if(!response.ok){
      await response.body?.cancel();
      if(response.status===429 || response.status===403)
        throw new ImportError('GitHub paused archive downloads. Try a ZIP upload.',new Date(Date.now()+Math.max(60,Number(response.headers.get('retry-after'))||0)*1000),true);
      throw new ImportError('GitHub archive unavailable. Try a ZIP upload.');
    }
    const chunks=[];
    let size=0;
    for await(const chunk of response.body){
      size+=chunk.length;
      if(size>config.archive)throw new ImportError('Archive exceeds download limit.');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }catch(e){
    if(e instanceof ImportError)throw e;
    throw new ImportError('Archive download failed. Retry or upload a ZIP.');
  }
}

async function unpack(buffer,progress,revision,config=limits){
  if(!Buffer.isBuffer(buffer)||buffer.length>config.archive)throw new ImportError('Invalid or oversized ZIP.');
  const deadline=Date.now()+config.timeout;
  const check=()=>{if(Date.now()>deadline)throw new ImportError('ZIP processing timed out.');};
  let zip;
  try{
    zip=await promisify(yauzl.fromBuffer)(buffer,{lazyEntries:true,strictFileNames:true});
    if(zip.entryCount>config.tree)throw new ImportError('Too many ZIP entries.');
    const entries=[];
    let expanded=0;
    await new Promise((resolve,reject)=>{
      zip.on('error',reject).once('end',resolve).on('entry',entry=>{
        const path=entry.fileName;
        const kind=(entry.externalFileAttributes>>>16)&0xf000;
        expanded+=entry.uncompressedSize;
        if(Date.now()>deadline || entries.length>=config.tree || expanded>config.expanded ||
          entry.uncompressedSize>Math.max(1,entry.compressedSize)*150 ||
          ![0,0x4000,0x8000].includes(kind)||entry.isEncrypted()||
          ![0,8].includes(entry.compressionMethod)||path.length>1024||path.split('/').length>60||
          /(^|\/)\.{1,2}(\/|$)|\/\/|[:\\\x00-\x1f]/.test(path))
          return reject(new ImportError('Unsafe ZIP entry or expansion limit exceeded.'));
        if(!path.endsWith('/'))entries.push(entry);
        zip.readEntry();
      });
      zip.readEntry();
    });
    if(!entries.length)throw new ImportError('Empty ZIP.');
    const prefix=entries[0].fileName.split('/')[0]+'/';
    const strip=!/^(?:node_modules|vendor|dist|build|coverage|out|target|\.[^/]*)\//i.test(prefix)&&entries.every(e=>e.fileName.startsWith(prefix))?prefix.length:0;
    const byPath=new Map();
    const candidates=entries.map(entry=>{
      const path=entry.fileName.slice(strip);
      if(sensitive(path))throw new ImportError('Sensitive ZIP path.');
      if(byPath.has(path))throw new ImportError('Duplicate ZIP path.');
      byPath.set(path,entry);
      return {path,size:entry.uncompressedSize,type:'blob',mode:'100644'};
    });
    const result=await selectFiles(candidates,config,{left:1},{sha:revision},async file=>{
      check();
      const entry=byPath.get(file.path);
      const stream=await promisify(zip.openReadStream.bind(zip))(entry);
      const chunks=[];
      let n=0;
      for await(const chunk of stream){
        check();
        if((n+=chunk.length)>file.size)throw new ImportError('Invalid ZIP size.');
        chunks.push(chunk);
      }
      const bytes=Buffer.concat(chunks);
      if(bytes.length!==file.size||crc32(bytes)!==entry.crc32)throw new ImportError('Corrupt ZIP file.');
      if(!isUtf8(bytes)||bytes.includes(0))return 'Binary file';
      const content=bytes.toString();
      if(sensitive(content))return 'Possible secret';
      if(content.startsWith('version https://git-lfs.github.com/'))return 'Git LFS pointer';
      file.blobSha=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
      file.content=content;
      file.lineCount=content?content.split('\n').length:0;
    },async (...args)=>{check();if(args[1]%20===0)await progress(...args);},'final');
    if(!result.indexedFileCount)throw new ImportError('No readable source or documentation in ZIP.');
    const {files,indexedFileCount,totalIndexedBytes}=result;
    return {files,fields:{activeCommitSha:revision,indexedFileCount,totalIndexedBytes,fileCount:files.length,
      skippedFileCount:files.length-indexedFileCount,coverage:files.length===indexedFileCount?'complete':'partial',truncated:false}};
  }catch(e){
    if(e instanceof ImportError)throw e;
    throw new ImportError('Invalid or unsupported ZIP archive.');
  }finally{zip?.close();}
}
module.exports={download,unpack};
