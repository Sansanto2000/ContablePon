# PonteContable

Llevá la cuenta de lo que prestás y te devuelven, en pesos y en dólares, con la inflación al día.

![Una cuenta con datos inventados](docs/captura.png)

## Usar

Descargá `dist/pontecontable.html` y abrilo con doble clic. No hay que instalar nada.

Conviene Chrome o Edge: ahí la app guarda sola en tu archivo. En Firefox y Safari hay que descargar una copia para guardar.

## Tus datos

Están en un archivo `.pontecontable` de tu computadora, y en una copia de recuperación dentro del navegador. **No van a GitHub ni a ningún servidor.** La app solo sale a internet para descargar los índices de inflación, y una política de seguridad le impide comunicarse con cualquier otro sitio.

Los archivos `.contablepon`, de cuando la app se llamaba ContablePon, se abren igual. El archivo es JSON legible. Hacele una copia de seguridad como a cualquier documento.

## Qué hace

- Cuentas por persona o proyecto, cada una con una solapa para pesos y otra para dólares. Los saldos son independientes. También fondos propios, que no suman en lo que te deben.
- Las cuentas saldadas se archivan solas y vuelven al cargarles un movimiento.
- Préstamos, devoluciones y ajustes, con medio de pago y categoría opcionales. Todo se puede editar y deshacer.
- Inflación automática y evolución del saldo.
- Un buscador que encuentra por detalle, tipo, medio, categoría, mes o importe.
- Exporta a CSV, imprime y arma un resumen para mandar.

## Cómo se calcula la inflación

El día 1 de cada mes se aplica el índice del mes anterior al saldo en pesos con el que cerró, de forma compuesta. Lo cargado ese mismo día 1 se ajusta recién al mes siguiente. Es automático y vale para todo lo prestado en pesos. Los dólares y los fondos propios no se ajustan.

| Fuente | Uso |
|---|---|
| [Series de Tiempo de datos.gob.ar](https://datosgobar.github.io/series-tiempo-ar-api/) (IPC Nacional de INDEC) | Principal |
| [ArgentinaDatos](https://argentinadatos.com) | Provisorio: el último mes, hasta que la oficial lo cargue y lo reemplace sola |
| Cargado a mano | Reemplaza a las otras dos |

La app los busca cada vez que la abrís y los guarda en tu archivo. Si falta un índice, lo avisa y completa el saldo cuando aparece.

## Precisión

La app no usa números de coma flotante (`double`) para los saldos, porque no representan bien los decimales. Usa enteros.

| Qué | Decimales |
|---|---|
| Importes que cargás y saldos que ves | **2**, exactos al centavo |
| Índices de inflación | **2** (2,25 %) |
| Cálculo interno de los saldos | **12** |

**Es seguro operar hasta 2 decimales.** La app no deja escribir letras ni un tercer decimal y, si pegás un importe con más decimales, lo rechaza en lugar de redondear sin avisar.

La inflación compuesta genera fracciones de centavo. La app las conserva de un mes a otro con 12 decimales y redondea solo al mostrar, así que no se acumulan: en 30 años al 2 % mensual, el error es menor a una cienmilésima de centavo.

Cada movimiento puede ser de hasta $ 1 billón, y los saldos se muestran exactos hasta $ 70 billones.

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
./build.sh                                        # genera dist/pontecontable.html
cargo test --manifest-path core/Cargo.toml        # pruebas del núcleo
node tests/ui.js                                  # pruebas en navegador (requiere Playwright)
```

- `core/`: modelo, inflación, saldos, edición, importación y exportación en Rust, compilado a WebAssembly.
- `web/`: interfaz, archivo local y descarga de índices.
- `tools/artifact.py`: arma la versión para publicar como artefacto de Claude, con los índices del día.
- `tools/gen_fixture.py`: genera la planilla inventada que usan las pruebas.
