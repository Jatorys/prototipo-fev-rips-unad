# Prototipo web FEV-RIPS

Proyecto aplicado de Ingeniería de Sistemas de la UNAD, Campoalegre, Huila. El prototipo reúne la factura electrónica en XML, el RIPS en JSON y la respuesta de validación en una misma fila. Desde **Ver CUV** se puede consultar el mensaje de la respuesta y, cuando la ruta lo permite, localizar el campo correspondiente en el RIPS.

## Recorrido por el código

- El [servidor local](programa/servidor.py) arranca la aplicación con Waitress. [Flask](programa/app.py) gestiona el acceso y las vistas.
- El [lector de facturas](programa/factura_parsers.py) extrae los datos de los tres archivos. La [generación del informe](programa/informe_blueprint.py) los reúne para la consulta.
- La [vista del informe](programa/templates/informe_facturas.html) y su [JavaScript](programa/static/js/informe_facturas.js) muestran los documentos y los hallazgos.

## Ejecutar en Windows

Con Python 3.13 instalado, abra PowerShell en la carpeta principal de esta copia. Ejecute las siguientes líneas. La tercera crea el usuario local «admin» y solicita una contraseña de su elección.

~~~powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe programa\gestionar_usuarios.py crear admin
.\.venv\Scripts\python.exe programa\servidor.py --abrir
~~~

El navegador abrirá la aplicación en [la dirección local del prototipo](http://127.0.0.2:8082/). Para volver a usarla, ejecute la última línea. Puede detener el servidor con Ctrl+C.

## Probar una consulta

1. Inicie sesión con la cuenta creada. Pulse **Elegir carpeta de facturas** y seleccione la carpeta **ejemplo** de este repositorio.
2. Escriba **CLASE** en **Meses** y pulse **Procesar**. En la fila **AULA101** podrá abrir el XML, el RIPS y el CUV.
3. Abra **Ver CUV** y consulte **AULA01**. La ruta lleva a la primera consulta del primer usuario. El valor de ejercicio es **CONSULTA-AULA**.

Los tres archivos del ejercicio y el identificador de entidad se crearon para esta demostración. La respuesta y su código son ficticios. El lote utilizado para el trabajo académico, el directorio operativo de entidades y las configuraciones de acceso se conservan fuera del repositorio.
