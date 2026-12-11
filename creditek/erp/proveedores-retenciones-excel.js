(function (global) {
  'use strict';

  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const docRel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkgRel = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const declaracion = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const logoUrl = '/creditek/shared/branding/creditek-logo.png';
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const letra = i => String.fromCharCode(65 + i); // Ambas hojas tienen menos de 26 columnas.

  function xml(valor) {
    return String(valor).replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function celda(ref, valor, estilo) {
    if (valor == null || valor === '') return '<c r="'+ref+'" s="'+estilo+'"/>';
    if (typeof valor === 'number') {
      if (!Number.isFinite(valor)) throw new Error('El informe incluye un importe inválido.');
      return '<c r="'+ref+'" s="'+estilo+'"><v>'+valor+'</v></c>';
    }
    return '<c r="'+ref+'" s="'+estilo+'" t="inlineStr"><is><t xml:space="preserve">'+xml(valor)+'</t></is></c>';
  }

  const estilos = {
    normal:0, titulo:1, contexto:2, etiqueta:3, indicador:4, cabecera:5,
    texto:6, importe:7, textoAlterno:8, importeAlterno:9, totalTexto:10, totalImporte:11, nota:12
  };

  function hoja({tabla, orden, anchos, detalle, periodo, proveedor, notas, alcance}) {
    const filas = [], uniones = [];
    const ultima = letra(orden.length-1);
    function fila(numero, altura, celdas) {
      filas.push('<row r="'+numero+'" ht="'+altura+'" customHeight="1">'+celdas.join('')+'</row>');
    }
    function banda(numero, inicio, fin, valor, estilo, altura) {
      uniones.push(inicio+numero+':'+fin+numero);
      fila(numero,altura,[celda(inicio+numero,valor,estilo)]);
    }
    const etiqueta = detalle ? 'Detalle por folio' : 'Retención en la fuente';
    banda(1,'B',ultima,etiqueta,estilos.titulo,32);
    banda(2,'B',ultima,periodo+'   ·   '+proveedor+'   ·   COP',estilos.contexto,22);
    const total = tabla.totalRows?.[0];
    if (detalle) {
      banda(4,'A',ultima,'Cada folio se incluye una vez según la fuente identificada.',estilos.contexto,25);
    } else {
      // El acumulado y los pendientes provienen de la consulta del período.
      banda(4,'A','B','Acumulado identificado',estilos.etiqueta,19);
      banda(5,'A','B',total[6],estilos.indicador,36);
      banda(6,'A',ultima,total[1]+' folios   ·   '+tabla.rows.length+' proveedores   ·   '+total[7]+' pendientes',estilos.contexto,23);
    }
    const inicio = detalle ? 6 : 8;
    fila(inicio,34,orden.map((origen,i) => celda(letra(i)+inicio,tabla.headers[origen],estilos.cabecera)));
    function escribir(datos, indice, esTotal) {
      const numero = inicio + indice + 1;
      const celdas = orden.map((origen,i) => {
        const dinero = tabla.columnTypes[origen] === 'currency';
        const alterna = indice % 2 === 1;
        let estilo = dinero ? estilos.importe : estilos.texto;
        if (alterna) estilo = dinero ? estilos.importeAlterno : estilos.textoAlterno;
        if (esTotal) estilo = dinero ? estilos.totalImporte : estilos.totalTexto;
        return celda(letra(i)+numero,datos[origen],estilo);
      });
      fila(numero,detalle ? 38 : 25,celdas);
    }
    tabla.rows.forEach((registro,i) => escribir(registro,i,false));
    const ultimaFila = inicio+tabla.rows.length;
    if (!detalle) {
      escribir(total,tabla.rows.length,true);
      [alcance,...notas].forEach((nota,i) => banda(ultimaFila+4+i,'A',ultima,nota,estilos.nota,32));
    }
    const columnas = anchos.map((ancho,i) => '<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+ancho+'" customWidth="1"/>').join('');
    const vista = detalle ? '<pane xSplit="2" ySplit="'+inicio+'" topLeftCell="C'+(inicio+1)+'" activePane="bottomRight" state="frozen"/>' : '';
    const filtro = detalle ? '<autoFilter ref="A'+inicio+':'+ultima+ultimaFila+'"/>' : '';
    return '<worksheet xmlns="'+ns+'" xmlns:r="'+docRel+'"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'+
      '<sheetViews><sheetView workbookViewId="0" showGridLines="0">'+vista+'</sheetView></sheetViews><cols>'+columnas+'</cols>'+
      '<sheetData>'+filas.join('')+'</sheetData>'+filtro+'<mergeCells count="'+uniones.length+'">'+uniones.map(r=>'<mergeCell ref="'+r+'"/>').join('')+'</mergeCells>'+
      '<pageMargins left="0.35" right="0.35" top="0.45" bottom="0.45" header="0.2" footer="0.2"/>'+
      '<pageSetup paperSize="9" orientation="landscape" fitToWidth="'+(detalle ? 2 : 1)+'" fitToHeight="0"/>'+
      '<headerFooter><oddFooter>&amp;LCreditek S.A.S. · KORA&amp;RPágina &amp;P de &amp;N</oddFooter></headerFooter><drawing r:id="rId1"/></worksheet>';
  }

  function estilosXml() {
    const fuente = (tamano,color,negrita=false) => '<font>'+(negrita?'<b/>':'')+'<sz val="'+tamano+'"/><color rgb="FF'+color+'"/><name val="Calibri"/></font>';
    const fuentes = [fuente(11,'132B46'),fuente(22,'0B1E3D',true),fuente(11,'465B70'),fuente(10,'08737A',true),
      fuente(24,'0B1E3D',true),fuente(11,'FFFFFF',true),fuente(11,'0B1E3D',true)];
    const relleno = color => '<fill><patternFill patternType="solid"><fgColor rgb="FF'+color+'"/><bgColor indexed="64"/></patternFill></fill>';
    const rellenos = ['<fill><patternFill patternType="none"/></fill>','<fill><patternFill patternType="gray125"/></fill>',
      relleno('0B1E3D'),relleno('F2F7FA'),relleno('DFF3F2')];
    const xf = (font=0,fill=0,formato=0,wrap=false) => '<xf numFmtId="'+formato+'" fontId="'+font+'" fillId="'+fill+'" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"'+(wrap?' wrapText="1"':'')+'/></xf>';
    const xfs = [xf(),xf(1),xf(2),xf(3),xf(4,0,164),xf(5,2,0,true),xf(0,0,0,true),xf(0,0,164),
      xf(0,3,0,true),xf(0,3,164),xf(6,4),xf(6,4,164),xf(2,0,0,true)];
    return '<styleSheet xmlns="'+ns+'"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot; #,##0.00;[Red](&quot;$&quot; #,##0.00);&quot;$&quot; 0.00"/></numFmts>'+
      '<fonts count="'+fuentes.length+'">'+fuentes.join('')+'</fonts><fills count="'+rellenos.length+'">'+rellenos.join('')+'</fills>'+
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
      '<cellXfs count="'+xfs.length+'">'+xfs.join('')+'</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }

  function relaciones(enlaces) {
    return '<Relationships xmlns="'+pkgRel+'">'+enlaces.map(([tipo,destino],i) =>
      '<Relationship Id="rId'+(i+1)+'" Type="'+docRel+'/'+tipo+'" Target="'+destino+'"/>').join('')+'</Relationships>';
  }

  function dibujo(logo) {
    const png = new DataView(logo.buffer,logo.byteOffset,logo.byteLength);
    if (png.byteLength < 24 || png.getUint32(0)!==0x89504e47 || !png.getUint32(16) || !png.getUint32(20)) throw new Error('El logo de Creditek no es válido.');
    // Tamaño en EMU según el PNG oficial. Mantiene su proporción si se actualiza la marca.
    const cy = 48 * 9525, cx = Math.round(cy * png.getUint32(16) / png.getUint32(20));
    return '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="'+docRel+'">'+
      '<xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>47625</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>76200</xdr:rowOff></xdr:from>'+
      '<xdr:ext cx="'+cx+'" cy="'+cy+'"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="Creditek" descr="Logo de Creditek"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>'+
      '<xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>'+
      '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="'+cx+'" cy="'+cy+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>';
  }

  function generar({tablas,periodo,proveedor,notas,alcance},logo,zip) {
    const [resumen,detalle] = tablas;
    const comun = {periodo,proveedor,notas,alcance};
    const hojas = [
      hoja({...comun,tabla:resumen,orden:[0,6,1,7,2,3,4,5],anchos:[29,24,11,14,19,19,19,18]}),
      hoja({...comun,tabla:detalle,detalle:true,orden:[0,1,3,10,9,4,5,6,7,8,11,12,2],anchos:[29,24,18,20,24,23,18,18,18,18,46,50,44]})
    ];
    const partes = {};
    const incluir = (ruta,contenido) => { partes[ruta] = zip.strToU8(declaracion+contenido); };
    const tipos = [['/xl/workbook.xml','spreadsheetml.sheet.main'],['/xl/styles.xml','spreadsheetml.styles']];
    const imagen = dibujo(logo);
    hojas.forEach((contenido,i) => {
      const n = i+1;
      incluir('xl/worksheets/sheet'+n+'.xml',contenido);
      incluir('xl/worksheets/_rels/sheet'+n+'.xml.rels',relaciones([['drawing','../drawings/drawing'+n+'.xml']]));
      incluir('xl/drawings/drawing'+n+'.xml',imagen);
      incluir('xl/drawings/_rels/drawing'+n+'.xml.rels',relaciones([['image','../media/creditek.png']]));
      tipos.push(['/xl/worksheets/sheet'+n+'.xml','spreadsheetml.worksheet'],['/xl/drawings/drawing'+n+'.xml','drawing']);
    });
    partes['xl/media/creditek.png'] = logo;
    incluir('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
      '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>'+
      tipos.map(([ruta,tipo])=>'<Override PartName="'+ruta+'" ContentType="application/vnd.openxmlformats-officedocument.'+tipo+'+xml"/>').join('')+'</Types>');
    incluir('_rels/.rels',relaciones([['officeDocument','xl/workbook.xml']]));
    incluir('xl/workbook.xml','<workbook xmlns="'+ns+'" xmlns:r="'+docRel+'"><bookViews><workbookView/></bookViews><sheets>'+
      '<sheet name="Resumen" sheetId="1" r:id="rId1"/><sheet name="Detalle por folio" sheetId="2" r:id="rId2"/></sheets></workbook>');
    incluir('xl/_rels/workbook.xml.rels',relaciones([['worksheet','worksheets/sheet1.xml'],['worksheet','worksheets/sheet2.xml'],['styles','styles.xml']]));
    incluir('xl/styles.xml',estilosXml());
    return zip.zipSync(partes,{level:4});
  }

  async function descargar(opciones) {
    const {isCurrent = () => true} = opciones;
    if (!global.fflate) throw new Error('Actualiza la página para cargar el exportador de Excel.');
    const respuesta = await fetch(logoUrl);
    if (!respuesta.ok) throw new Error('No se pudo cargar el logo de Creditek. Vuelve a intentar.');
    const logo = new Uint8Array(await respuesta.arrayBuffer());
    if (!isCurrent()) return;
    const bytes = generar(opciones,logo,global.fflate);
    const enlace = document.createElement('a');
    enlace.download = opciones.archivo.replace(/(?:\.xlsx)?$/i,'.xlsx');
    enlace.href = URL.createObjectURL(new Blob([bytes],{type:mime}));
    document.body.append(enlace);
    try { enlace.click(); }
    finally { enlace.remove(); setTimeout(() => URL.revokeObjectURL(enlace.href),60000); }
  }

  global.CreditekRetencionesExcel = Object.freeze({descargar});
})(globalThis);
