const { basename, dirname, extname } = require('node:path').posix;
const { sensitive } = require('./githubService');
const languages = {
  js:'JavaScript', jsx:'JavaScript', mjs:'JavaScript', cjs:'JavaScript', ts:'TypeScript', tsx:'TypeScript',
  py:'Python', java:'Java', go:'Go', rs:'Rust', php:'PHP', rb:'Ruby', kt:'Kotlin', cs:'C#',
  c:'C', cpp:'C++', cc:'C++', swift:'Swift', scala:'Scala', vue:'Vue', svelte:'Svelte',
  html:'HTML', css:'CSS', scss:'SCSS', sql:'SQL', sh:'Shell'
};
const catalog = {
  Frontend:{redux:'Redux','react-redux':'React Redux',tailwindcss:'Tailwind CSS','react-dom':'React',react:'React', next:'Next.js', vue:'Vue', '@angular/core':'Angular', svelte:'Svelte'},
  Backend:{express:'Express', '@nestjs/core':'NestJS', django:'Django', flask:'Flask', fastapi:'FastAPI',
    'spring-boot':'Spring Boot','org.springframework.boot':'Spring Boot','laravel/framework':'Laravel',
    'github.com/gin-gonic/gin':'Gin', 'actix-web':'Actix Web'},
  Database:{mongodb:'MongoDB',pg:'PostgreSQL', postgresql:'PostgreSQL',
    psycopg2:'PostgreSQL', mysql:'MySQL', mysql2:'MySQL','mysql-connector-j':'MySQL', redis:'Redis'},
  ORM:{mongoose:'Mongoose',prisma:'Prisma','@prisma/client':'Prisma',sequelize:'Sequelize',typeorm:'TypeORM',sqlalchemy:'SQLAlchemy'},
  Authentication:{jsonwebtoken:'JWT', bcryptjs:'bcryptjs', passport:'Passport', bcrypt:'bcrypt'},
  Testing:{jest:'Jest',vitest:'Vitest',pytest:'pytest',junit:'JUnit',playwright:'Playwright','node:test':'Node test'},
  Build:{vite:'Vite',webpack:'Webpack',typescript:'TypeScript'},
  Integration:{stripe:'Stripe',nodemailer:'Nodemailer','@octokit/rest':'GitHub REST'},
  API:{graphql:'GraphQL',axios:'Axios', 'socket.io':'Socket.IO'},
  AI:{'@google/genai':'Gemini',openai:'OpenAI','google-genai':'Gemini'}
};
const packages = new Map();
for (const [category, group] of Object.entries(catalog))
  for (const [key,name] of Object.entries(group)) packages.set(key,{category,name});

function role(path) {
  const rules = [
    ['Documentation', /(^|\/)(readme[^/]*|docs\/.*)$|\.(mdx?|rst)$/i],
    ['Manifest', /^(package\.json|requirements\.txt|pyproject\.toml|pom\.xml|build\.gradle|go\.mod|cargo\.toml|composer\.json)$/i],
    ['Tests', /(^|\/)(__tests__|tests?)\/|\.(spec|test)\./i],
    ['Entry points', /^(index|app|server|main|manage|__main__)\.(?:[cm]?[jt]sx?|py|java|go|html|php|rs)$/i],
    ['Routes', /routes?|routers?/i], ['Controllers', /controller/i], ['Services', /service/i],
    ['Models', /(^|\/)models?\/|model\./i], ['Middleware', /middleware/i],
    ['Deployment', /docker|\.github\/workflows\/|vercel\.json/i],
    ['Configuration', /config|\.ya?ml$/i], ['Pages', /(^|\/)pages?\//i],
    ['Components', /components?\/|\.(jsx|tsx|vue|svelte)$/i], ['Utilities', /utils?|helpers?/i]
  ];
  return rules.find(([name,re])=>re.test(['Manifest','Entry points'].includes(name)?basename(path):path))?.[0] || 'Other';
}

function eligible({path,content}) {
  return Boolean(content?.trim()) && !sensitive(content) && !sensitive(path) &&
    !/(^|\/)(\.env|\.npmrc|\.netrc|id_rsa|id_ed25519|node_modules|dist|vendor|build|coverage|target|.*(?:credentials?|secrets?|private[-_]?key|service[-_]?account))|\.(min|generated)\.|\.lock$|lock\.(json|yaml)$|\.(pem|key|p12|map|pfx)$/i.test(path)
    && !content.includes('\0') && !content.split('\n').some(line=>line.length>4000);
}

function inspect(files, repo = {}, edges=require("./architecture").architecture(files).edges) {
  const technologies = [], seen = new Set(), directories = new Set(), counts = {};
  const structure = files.map(file => {
    const {path,content} = file;
    const group = role(path), base = basename(path).toLowerCase();
    const ext=extname(base).slice(1);
    const language=Object.hasOwn(languages,ext)?languages[ext]:undefined;
    if (typeof language==='string') counts[language] = (counts[language] || 0)+1;
    for (let dir=dirname(path); dir!=='.' && dir!=='/'; dir=dirname(dir)) directories.add(dir);
    function add(category,name,method='Configuration') {
      const key = [category,name,method].join('/');
      if (!seen.has(key)) technologies.push({category,name,method,path});
      seen.add(key);
    }
    function dependency(key,method='Declared dependency') {
      const match = packages.get(key.toLowerCase());
      if (match) add(match.category,match.name,method);
    }
    if (base==='package.json' || base==='composer.json') {
      try {
        const json=JSON.parse(content);
        for (const field of ['dependencies','devDependencies','peerDependencies','optionalDependencies','require','require-dev'])
          for (const key of Object.keys(json[field] || {})) dependency(key);
        const manager=json.packageManager?.split('@')[0];
        if (['npm','pnpm','yarn','bun'].includes(manager)) add('Package manager',manager);
        if (base==='composer.json') add('Package manager','Composer');
      } catch { /* Invalid manifest provides no reliable dependency list. */ }
    } else if (group==='Manifest') {
      const tool={'pom.xml':'Maven','build.gradle':'Gradle','go.mod':'Go modules','cargo.toml':'Cargo'}[base];
      if (tool) add('Build',tool);
      for (const raw of content.split('\n')) {
        const line=raw.replace(/\s+#.*$|<!--.*?-->/g,'').trim();
        if(base==='requirements.txt') {
          const name=line.match(/^[\w.-]+/)?.[0];
          if(name) dependency(name);
          continue;
        }
        if(base==='pyproject.toml' && !/^(?:dependencies\s*=|["']|[\w.-]+\s*=)/.test(line)) continue;
        if(base==='pyproject.toml' && /^(?:name|description|authors|readme|version)\s*=/.test(line)) continue;
        if(base==='cargo.toml' && !/^[\w-]+\s*=/.test(line)) continue;
        if(base==='cargo.toml') { dependency(line.split('=')[0].trim()); continue; }
        if(base==='pom.xml' && !/<(?:artifactId|groupId)>/.test(line)) continue;
        if(base==='build.gradle' && !/['"][^'"]+:[^'"]+/.test(line)) continue;
        if (/^\s*(#|\/\/|<!--)/.test(line)) continue;
        for (const token of line.match(/[@\w./-]+/g)||[]) dependency(token.startsWith('spring-boot-')?'spring-boot':token);
      }
    }
    if (/^\.github\/workflows\/.+\.ya?ml$/.test(path)) add('Automation','GitHub Actions');
    if (base==='package.json' && /"node"\s*:/.test(content)) add('Runtime','Node.js');
    if (edges.some(e=>e.from===path && e.specifier?.startsWith('node:'))) add('Runtime','Node.js','Source import');
    if (/^(dockerfile|(?:docker-)?compose\.ya?ml)$/.test(base)) add('Deployment','Docker');
    if (/^(next|nuxt|svelte|astro)\.config\./.test(base))
      add('Frontend',({next:'Next.js',nuxt:'Nuxt',svelte:'Svelte',astro:'Astro'})[base.split('.')[0]]);
    if (/^vite\.config\./.test(base)) add('Build','Vite');
    if (group==='Documentation') {
      for(const m of content.matchAll(/^\s*(npm|yarn|pnpm|bun|pip) (?:install|run|start|add)\b/gm)) add('Package manager',m[1],'Documented command');
    }
    if (language==='Python' || language==='Java')
      for (const m of content.matchAll(/^\s*(?:from|import)\s+([\w.]+)/gm))
        dependency(m[1].startsWith('org.springframework.boot.')?'spring-boot':m[1].split('.')[0],'Source import');
    for(const edge of edges) if(edge.from===path && edge.kind==='external') dependency(edge.specifier.split('/').slice(0,edge.specifier.startsWith('@')?2:1).join('/'),'Source import');
    return {path,group,language,available:eligible(file)};
  });
  return {known:repo.fileCount,coverage:repo.coverage,structure,technologies,languages:counts,directories:[...directories].sort(),indexed:files.length,
    source:Object.values(counts).reduce((n,x)=>n+x,0),commit:repo.activeCommitSha,indexedAt:repo.lastImportedAt};
}
module.exports={inspect,role,eligible};
