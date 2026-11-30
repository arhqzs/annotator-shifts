/* Builds the two deployable files from src/:
     index.html            -> standalone site (GitHub Pages + Firebase)
     claude-artifact.html  -> the same app as a Claude Artifact (uses Claude's built-in database)
   Usage: node build.js */
const fs=require('fs'), path=require('path');
const rd=f=>fs.readFileSync(path.join(__dirname,'src',f),'utf8').replace(/\r\n/g,'\n');
const css=rd('app.css'), js=rd('app.js'), body=rd('body.html');
const head=`<title>Annotator Shifts</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap" rel="stylesheet">
<style>
${css}</style>
`;
const firebase=`<script src="https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js"></script>
<script>window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCXeMIU9ntG2AVDjrQHXf_z-lw0d71_5Fg",
  authDomain: "annotator-shifts.firebaseapp.com",
  projectId: "annotator-shifts",
  storageBucket: "annotator-shifts.firebasestorage.app",
  messagingSenderId: "301600161198",
  appId: "1:301600161198:web:d33c01e876c7ce60b55c3f"
};</script>
`;
const script=`<script>\n${js}</script>\n`;
if(js.includes('</script')) throw new Error('app.js must not contain a closing script tag');
new Function(js.replace(/^\(function\(\)\{/,'(function(){return;')); // syntax check only
const standalone=`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='9' fill='%234f46e5'/%3E%3Cpath d='M9 16.5l4.5 4.5L23 11.5' fill='none' stroke='%23fff' stroke-width='3.2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E">
${head}</head>
<body>
${body}
${firebase}${script}
</body>
</html>
`;
const artifact=`${head}
${body}
${script}`;
fs.writeFileSync(path.join(__dirname,'index.html'),standalone);
fs.writeFileSync(path.join(__dirname,'claude-artifact.html'),artifact);
console.log('built index.html ('+standalone.length+' bytes) and claude-artifact.html ('+artifact.length+' bytes)');
