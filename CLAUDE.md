# CLAUDE.md

## Datos personales

El repositorio es público. Nunca subas datos reales: ni nombres, ni importes, ni planillas, ni capturas. Las pruebas y los ejemplos usan personas inventadas.

## Convenciones

- Los importes son centavos enteros (`i64`) y los índices, centésimos de punto. Los saldos se componen con `money::Exact` (12 decimales) y se redondean solo al mostrar. Nada de coma flotante en los saldos.
- La inflación se calcula, no se guarda como movimiento.
- Las reglas van en `core/`; `web/` solo muestra lo que el núcleo responde.
- Los textos del usuario se insertan como nodos de texto, nunca como HTML.
- Si cambia el formato del archivo, los anteriores se tienen que seguir abriendo.
- `dist/pontecontable.html` se versiona: corré `./build.sh` antes de cada commit que toque `core/` o `web/`.

## Formato de los commits

El mismo de [Partitura](https://github.com/Sansanto2000/Partitura):

```
<feat|fix>: [ID-XXX] <emoji> <descripción breve>
```

- `XXX` es el número del issue de GitHub. Si no hay issue, se omite `[ID-XXX]`.
- El emoji es un gitmoji, como carácter (✨) o como código (`:sparkles:`).
- La descripción va en español.
- Commits chicos y de un solo propósito.
