# ContablePon

Llevá la cuenta de lo que prestás y te devuelven, en pesos y en dólares, con la inflación al día.

![Una cuenta con datos inventados](docs/captura.png)

## Usar

Descargá `dist/contablepon.html` y abrilo con doble clic. No hay que instalar nada.

Conviene Chrome o Edge: ahí la app guarda sola en tu archivo. En Firefox y Safari hay que descargar una copia para guardar.

## Tus datos

Están en un archivo `.contablepon` de tu computadora, y en una copia de recuperación dentro del navegador. **No van a GitHub ni a ningún servidor.** La app solo sale a internet para descargar los índices de inflación, y una política de seguridad le impide comunicarse con cualquier otro sitio.

El archivo es JSON legible. Hacele una copia de seguridad como a cualquier documento.

## Qué hace

- Cuentas por persona o proyecto, cada una con pesos y dólares. También fondos propios, que no suman en lo que te deben.
- Préstamos, devoluciones y ajustes, con medio de pago y categoría opcionales. Todo se puede editar y deshacer.
- Inflación automática y evolución del saldo.
- Un buscador que encuentra por detalle, tipo, medio, categoría, mes o importe.
- Importa la planilla `.xlsx` de préstamos y avisa los errores que encuentra en ella, sin modificarla.
- Exporta a CSV, imprime y arma un resumen para mandar.

## Cómo se calcula la inflación

El día 1 de cada mes se aplica el índice del mes anterior al saldo en pesos con el que cerró, de forma compuesta. Lo cargado ese mismo día 1 se ajusta recién al mes siguiente. Los dólares no se ajustan, y se puede apagar por cuenta.

| Fuente | Uso |
|---|---|
| [Series de Tiempo de datos.gob.ar](https://datosgobar.github.io/series-tiempo-ar-api/) (IPC Nacional de INDEC) | Principal |
| [ArgentinaDatos](https://argentinadatos.com) | El último mes, hasta que la oficial lo publique |
| Cargado a mano | Reemplaza a las otras dos |

Si falta un índice, la app lo avisa y completa el saldo cuando se publica.

## Atajos

| Tecla | Acción |
|---|---|
| `N` `D` | Presté, me devolvieron |
| `/` | Buscar |
| `↑` `↓` | Moverse entre movimientos |
| `Ctrl` + `Z Y S` | Deshacer, rehacer, guardar |
| `?` | Ayuda |

## Desarrollar

Requiere Rust (con `rustup`) y Python 3.

```sh
./build.sh                                        # genera dist/contablepon.html
cargo test --manifest-path core/Cargo.toml        # pruebas del núcleo
node tests/ui.js                                  # pruebas en navegador (requiere Playwright)
```

- `core/`: modelo, inflación, saldos, edición, importación y exportación en Rust, compilado a WebAssembly.
- `web/`: interfaz, archivo local y descarga de índices.
- `tools/gen_fixture.py`: genera la planilla inventada que usan las pruebas.
