# FEVRIPSUNAD USB · Prototipo final

Proyecto aplicado de Ingeniería de Sistemas de la UNAD, Campoalegre, Huila. El prototipo permite consultar la factura electrónica, el RIPS y la respuesta de validación desde una misma fila. Esta versión incorpora filtros del listado, resúmenes y exportaciones de CUPS de consultas y procedimientos a Excel.

**[Descargar el prototipo final para Windows x64](https://github.com/Jatorys/prototipo-fev-rips-unad/releases/download/prototipo-final-2026/FEVRIPSUNAD_USB_final.zip)**

## Probar las dos facturas de ejemplo

1. Extraiga todo el ZIP. Abra **FEVRIPSUNAD USB** y ejecute **INICIAR.cmd**. La primera vez se le pedirá crear una contraseña para **admin**.
2. Inicie sesión. En **Opciones avanzadas**, pulse **Elegir carpeta de facturas** y seleccione **prueba**, la carpeta ubicada al lado de **FEVRIPSUNAD USB**.
3. Escriba **202601** en **Meses** y pulse **Procesar**. Para **FAC001**, abra **Ver CUV** y consulte **RVC017**. Para **FAC002**, abra **Ver CUV** y consulte **RVC059**.
4. Para consultar los archivos de origen utilice **Ver XML** y **Ver RIPS**. Los resúmenes de CUPS del informe ofrecen las descargas de consultas y procedimientos.

El programa se ejecuta en el equipo y abre el navegador en [la dirección local del prototipo](http://127.0.0.4:8084/). El paquete incluye el intérprete de Python y las bibliotecas. Mantenga abierta la ventana de inicio mientras lo usa.

Las dos facturas se adaptaron para uso académico. Los identificadores y valores individuales fueron sustituidos. El lote operativo y las credenciales se conservan fuera de la entrega pública.

[Código del programa](FEVRIPSUNAD%20USB/programa/) · [Carpeta de ejemplos](prueba/202601/FACTURAS_SALUD/)
