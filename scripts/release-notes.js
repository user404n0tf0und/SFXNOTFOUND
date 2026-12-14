// Prints the CHANGELOG.md section for a version (default: package.json version)
const fs = require('fs');
const version = process.argv[2] || require('../package.json').version;
const md = fs.readFileSync(require('path').join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
const m = md.match(new RegExp(`^## ${version.replace(/\./g, '\\.')}\\s*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm'));
process.stdout.write(m ? m[1].trim() + '\n' : `SFXNOTFOUND ${version}\n`);
