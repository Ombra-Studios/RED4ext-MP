// Link-safe output for the generator tools (same discipline as checkedPath() in tools/build.cjs).
// Inside the project every path component from the project root down to the target file is checked with
// lstat: a symbolic link or junction (Node reports junctions as symbolic links) is refused, never followed.
// Outside the project the folder was chosen by the user: only the folders created here, the final folder and
// the target file are checked. Data goes to a temp file in the checked folder and is renamed over the target,
// so a link planted at the target after the check is replaced, not written through.
'use strict';
const crypto = require('node:crypto');

const inside = (path, parent, child) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
const lstatOrNull = (fs, p) => { try { return fs.lstatSync(p); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };
const refuseLink = p => { throw Error('Refusing to write through a symbolic link or junction: ' + p); };

// Returns the resolved folder after creating its missing components one at a time.
function checkedDir({fs, path, root, dir}) {
  if (!fs || !path || typeof root !== 'string' || typeof dir !== 'string' || dir.includes('\0')) throw Error('checkedDir requires {fs, path, root, dir}');
  const base = path.resolve(root), target = path.resolve(dir);
  let cursor = base, parts;
  if (inside(path, base, target)) parts = path.relative(base, target).split(path.sep).filter(Boolean);
  else {
    cursor = target; parts = [];
    while (!lstatOrNull(fs, cursor) && path.dirname(cursor) !== cursor) { parts.unshift(path.basename(cursor)); cursor = path.dirname(cursor); }
    if (!parts.length) { const st = lstatOrNull(fs, cursor); if (st && st.isSymbolicLink()) refuseLink(cursor); }
  }
  for (const part of parts) {
    cursor = path.join(cursor, part);
    let st = lstatOrNull(fs, cursor);
    if (!st) { fs.mkdirSync(cursor); st = fs.lstatSync(cursor); }
    if (st.isSymbolicLink()) refuseLink(cursor);
    if (!st.isDirectory()) throw Error('Not a directory: ' + cursor);
  }
  return target;
}

function writeFileSafe({fs, path, root, file, data}) {
  if (typeof file !== 'string' || !file.length || file.includes('\0')) throw Error('writeFileSafe requires a file path');
  const target = path.resolve(file), dir = checkedDir({fs, path, root, dir: path.dirname(target)});
  const st = lstatOrNull(fs, target);
  if (st && st.isSymbolicLink()) refuseLink(target);
  if (st && !st.isFile()) throw Error('Not a regular file: ' + target);
  const tmp = path.join(dir, '.' + path.basename(target) + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp');
  try { fs.writeFileSync(tmp, data, {flag: 'wx'}); fs.renameSync(tmp, target); }
  catch (error) { try { fs.rmSync(tmp, {force: true}); } catch (_) { /* best effort */ } throw error; }
  return target;
}

module.exports = {checkedDir, writeFileSafe};
