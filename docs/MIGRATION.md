# Migrare asistată din RED4ext C++ / redscript

Din rădăcina RED4ext-MP, cu Node.js:
```powershell
npm run migrate -- "C:/Mods/OriginalSource" ombra_inventory "C:/Mods/ombra-inventory-port"
```

Output trebuie să fie un director nou (părintele trebuie să existe).
Se creează migration-report.json, plugins.fragment.json, README.md și modulele
plugins/ombra_inventory/server.js și client.js. Modulele sunt dezactivate
implicit și Main raportează eroare dacă sunt activate înainte de portare.

Raportul offline semnalează fișiere binare, surse .reds, asseturi candidate și
pattern-uri de cod precum hook-uri, acces la memorie, RTTI, TweakDB și dependențe.
Este euristic și poate rata simboluri; nu demonstrează compatibilitatea.

Nu se copiază/încarcă DLL-uri, nu se compilează redscript, nu se execută surse și
nu se modifică modurile originale. Trebuie portată manual logica și verificată
licența sursei. După verificare integrează fragmentul în plugins.json fără să
înlocuiești intrările existente. Folosește npm run build, npm run verify și
npm test, apoi teste în CyberMP real.
