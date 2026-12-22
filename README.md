# Consultorio odontológico (Venezuela)

Agenda, pacientes, historia clínica con odontograma, archivos y consentimiento firmado.
Plan y obligaciones legales investigadas: carpeta `docs/`.

## Probar con datos ficticios

```powershell
npm install
```

```powershell
npm run demo
```

Abra http://localhost:3000. El usuario de prueba está en `src/lib/demo.ts`. Usa la base `data/demo` y solo responde en esta computadora.

## Usar en el consultorio

```powershell
npm run build
```

```powershell
npm start
```

- La primera vez aparece la pantalla para crear el consultorio. **Créelo antes de dejar que otros entren a la red.**
- Desde el teléfono, en la misma WiFi: `http://IP-DE-LA-COMPUTADORA:3000`. Windows puede pedir permiso en el firewall.
- En la red local la conexión va sin cifrar (HTTP). No la publique en internet así.
- Los datos quedan en `data/pg`. No ejecute dos copias de la app sobre la misma carpeta.
- Con `DATABASE_URL` se usa un servidor PostgreSQL en vez de `data/pg`.

## Respaldo

En la app: **Ajustes → Respaldo**. Elija una carpeta (lo mejor: disco externo, o una carpeta de OneDrive o Google Drive) y una contraseña.

- Se hace solo mientras la app esté encendida: cada 2 horas si hubo cambios, y al menos una vez al día. Se guarda una copia por día durante 30 días.
- La copia incluye todo (pacientes, historias, radiografías, firmas y usuarios) y va cifrada.
- **Anote la contraseña fuera de la computadora.** Sin ella no hay forma de abrir el respaldo.

### Recuperar los datos

Con la app apagada. Si existe `data/pg`, cámbiele el nombre antes (no la borre): la restauración nunca escribe encima.

```powershell
node scripts/restore.mjs "E:\Respaldos\respaldo-AAAA-MM-DD_HH-MM-SS.odb"
```

Para solo comprobar que una copia sirve, sin escribir nada, agregue `--revisar` al final. Conviene hacerlo una vez al mes.

## Contraseñas

- Cada usuario cambia la suya en **Ajustes → Mi cuenta**.
- El odontólogo debe generar ahí su **código de recuperación** y anotarlo fuera de la computadora. Sirve una vez, desde «Olvidé mi contraseña».
- Si la asistente olvida la suya, el odontólogo le pone una nueva en **Ajustes → Usuarios**.
- Al restaurar un respaldo vuelven las contraseñas que había cuando se hizo la copia.

Si se perdieron la contraseña y el código, en la computadora del consultorio y con la app apagada:

```powershell
node scripts/reset-password.mjs nombre-de-usuario
```

## Pruebas

```powershell
npm test
```

```powershell
npm run typecheck
```
