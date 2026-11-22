# Prototipo FEV-RIPS USB

Esta entrega contiene el prototipo portátil de Windows y dos facturas de ejemplo para la sustentación de Ingeniería de Sistemas de la UNAD. El intérprete de Python y las bibliotecas se incluyen en la carpeta del programa.

## Abrir el prototipo

1. Descargue [el paquete completo](https://github.com/Jatorys/prototipo-fev-rips-unad/archive/refs/heads/main.zip) y extraiga el ZIP en una carpeta con permiso de escritura.
2. Abra **Prototipo FEV-RIPS USB** y haga doble clic en **INICIAR.cmd**. En el primer inicio, cree una contraseña propia para el usuario **admin**. Mantenga abierta la ventana de inicio mientras usa el programa.
3. Inicie sesión en el navegador. En **Elegir carpeta de facturas**, seleccione la carpeta **prueba** que se extrajo junto a **Prototipo FEV-RIPS USB**.
4. En **Meses**, escriba **202601** y pulse **Procesar**. Aparecerán dos filas de pago por evento. En cada una puede abrir **Ver XML**, **Ver RIPS** y **Ver CUV**.

## Facturas de ejemplo

| Factura | Qué se puede revisar |
| --- | --- |
| FAC001 | Respuesta de una factura con consulta y urgencias. En **Ver CUV**, el código RVC017 señala el campo de la consulta. |
| FAC002 | Respuesta de una factura con procedimiento. En **Ver CUV**, el código RVC059 señala el campo del procedimiento. |

Las dos copias proceden de facturas distintas del lote académico. Conservan los tipos de servicio, los códigos de notificación y las rutas observadas. Para compartirlas se sustituyeron los identificadores y valores individuales, y se retiraron las firmas y documentos electrónicos originales. Los ejemplos son de uso didáctico.

[Carpeta del programa](Prototipo%20FEV-RIPS%20USB/) · [Código fuente](Prototipo%20FEV-RIPS%20USB/programa/) · [Dos facturas de ejemplo](prueba/202601/FACTURAS_SALUD/)
