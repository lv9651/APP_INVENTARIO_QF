/**
 * Normaliza una fecha a formato YYYY-MM-DD para agrupar de forma consistente.
 */
export const normalizarFechaLote = (fecha, emptyValue = 'SIN_FECHA') => {
  if (!fecha) return emptyValue;
  try {
    const str = String(fecha).trim();
    const part = str.split('T')[0].split(' ')[0].trim();
    if (part.length === 10 && part.includes('-')) {
      return part;
    }
    const d = new Date(fecha);
    if (!isNaN(d.getTime())) {
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    }
    return part || emptyValue;
  } catch (e) {
    return String(fecha);
  }
};

/**
 * Formatea una fecha a dd/mm/yyyy para visualización compacta en tarjetas.
 */
export const formatearFechaCorta = (fecha) => {
  if (!fecha) return '';
  try {
    const norm = normalizarFechaLote(fecha, '');
    if (!norm) return '';
    const parts = norm.split('-');
    if (parts.length === 3 && parts[0].length === 4) {
      const [yyyy, mm, dd] = parts;
      return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`;
    }
    return norm;
  } catch (e) {
    return String(fecha);
  }
};

/**
 * Obtiene el timestamp numérico de una fecha para ordenar de más reciente a más antigua.
 */
export const obtenerTimestampFecha = (fecha) => {
  if (!fecha) return 0;
  try {
    const d = new Date(fecha);
    const t = d.getTime();
    return isNaN(t) ? 0 : t;
  } catch (e) {
    return 0;
  }
};

/**
 * Consolida sub-lotes idénticos de Droguería por (opcionalmente código de producto +)
 * numeroLote, fechaValidez e idalmacensucursal, soportando múltiples conteos (1, 2 y 3).
 * - Deduplica por idproductolote para no sumar doble stockSistema entre conteos.
 * - Calcula conteo1, conteo2 y conteo3 (null si el lote no fue registrado en ese conteo).
 * - Determina stockFisico efectivo a partir del último conteo registrado en el grupo.
 * - En modo edición (isEditMode), inicializa cantInput con el valor del conteoActual
 *   (o vacío '' en conteo 2/3 si aún no fue recontado en ese conteo).
 */
export const consolidarLotesDrogueria = (
  rawList,
  {
    incluirProductoEnClave = false,
    isEditMode = false,
    conteoActual = 1,
    defaultSucursalId = 66,
    defaultSucursalNombre = 'Q. F. DROGUERIA',
  } = {}
) => {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];

  const conteoActualNum = Number(conteoActual) || 1;
  const gruposMap = new Map();

  rawList.forEach((item, idx) => {
    const codBarra = String(
      item.CodigoBarra || item.codigobarra || item.codigoBarra || item.codigoBarras || ''
    ).trim();
    const idProducto = String(item.idproducto || item.idProducto || '').trim();
    const numLote = String(item.numeroLote || item.numLote || item.NumLote || 'S/L').trim();
    const fValidezRaw = item.fechaValidez || item.fechavalidez || null;
    const fValidezNorm = normalizarFechaLote(fValidezRaw, 'SIN_FECHA');
    const idAlmSuc =
      item.idalmacensucursal !== null && item.idalmacensucursal !== undefined
        ? String(item.idalmacensucursal).trim()
        : '0';

    const claveBase = `${numLote.toUpperCase()}__${fValidezNorm}__${idAlmSuc}`;
    const groupKey = incluirProductoEnClave
      ? `${codBarra || idProducto}__${claveBase}`
      : claveBase;

    const cantExistNum =
      parseFloat(item.cantidadExistencial ?? item.cantExistencial ?? item.CantExistencial ?? 0) || 0;
    const tieneCantNueva =
      item.cant_nueva !== undefined ||
      item.cantNueva !== undefined ||
      item.Cant_nueva !== undefined ||
      item.cant_Nueva !== undefined;
    const cantNuevaNum =
      parseFloat(item.cant_nueva ?? item.cantNueva ?? item.Cant_nueva ?? item.cant_Nueva ?? 0) || 0;
    const fRecepcion = item.fechaRecepcion || item.fecharecepcion || null;
    const conteoRaw = item.conteo ?? item.Conteo ?? null;
    const conteoNum = Math.min(3, Math.max(1, Number(conteoRaw || 1)));
    const esRegistroInventario = conteoRaw !== null || tieneCantNueva;

    const subKey =
      item.idproductolote !== null && item.idproductolote !== undefined
        ? String(item.idproductolote)
        : `idx_${idx}`;

    const empleadoReg =
      item.empleadoRegistro ||
      item.EmpleadoRegistro ||
      item.usuarioRegistro ||
      item.UsuarioRegistro ||
      '';
    const fechaActTs = obtenerTimestampFecha(
      item.fechaActualizacion || item.FechaActualizacion || item.fechaRegistro || item.FechaRegistro
    );

    if (!gruposMap.has(groupKey)) {
      gruposMap.set(groupKey, {
        key: groupKey,
        groupKey,
        idproducto: idProducto,
        codigoBarra: codBarra,
        codigoBarras: codBarra,
        descripcion: item.Descripcion || item.descripcion || '',
        laboratorio: item.laboratorio || item.Laboratorio || '',
        precioc: parseFloat(item.precioc) || 0,
        empleadoRegistro: empleadoReg,
        _ultimoConteoMeta: esRegistroInventario ? conteoNum : 0,
        _ultimoFechaMeta: fechaActTs,
        idaperturainventario: item.idaperturainventario,
        numeroLote: numLote,
        numLote,
        fechaValidez: fValidezRaw,
        fechaVencimiento: fValidezRaw ? normalizarFechaLote(fValidezRaw, '') : '',
        idalmacensucursal: item.idalmacensucursal,
        idsucursal: item.idsucursal || defaultSucursalId,
        nombresucursal: item.nombresucursal || defaultSucursalNombre,
        subLotesById: new Map(),
        conteosBySub: {
          1: new Map(),
          2: new Map(),
          3: new Map(),
        },
      });
    }

    const grupo = gruposMap.get(groupKey);
    if (!grupo.idproducto && idProducto) grupo.idproducto = idProducto;
    if (!grupo.descripcion && (item.Descripcion || item.descripcion)) {
      grupo.descripcion = item.Descripcion || item.descripcion;
    }
    if (!grupo.laboratorio && (item.laboratorio || item.Laboratorio)) {
      grupo.laboratorio = item.laboratorio || item.Laboratorio;
    }
    if (!grupo.precioc && parseFloat(item.precioc)) {
      grupo.precioc = parseFloat(item.precioc) || 0;
    }

    if (
      empleadoReg &&
      (conteoNum > grupo._ultimoConteoMeta ||
        (conteoNum === grupo._ultimoConteoMeta && fechaActTs >= grupo._ultimoFechaMeta))
    ) {
      grupo.empleadoRegistro = empleadoReg;
      grupo._ultimoConteoMeta = conteoNum;
      grupo._ultimoFechaMeta = fechaActTs;
    }

    if (!grupo.subLotesById.has(subKey)) {
      grupo.subLotesById.set(subKey, {
        key: subKey,
        idproductolote: item.idproductolote,
        idalmacensucursal: item.idalmacensucursal,
        numeroLote: numLote,
        fechaRecepcion: fRecepcion,
        fechaValidez: fValidezRaw,
        fechaFabricacion: item.fechaFabricacion || item.fechafabricacion || null,
        cantidadExistencial: cantExistNum,
        cantNueva: String(cantNuevaNum),
        cant_nueva: cantNuevaNum,
        idsucursal: item.idsucursal || defaultSucursalId,
        nombresucursal: item.nombresucursal || defaultSucursalNombre,
        conteos: {},
      });
    } else {
      const existingSub = grupo.subLotesById.get(subKey);
      if (cantExistNum > existingSub.cantidadExistencial) {
        existingSub.cantidadExistencial = cantExistNum;
      }
      if (!existingSub.fechaRecepcion && fRecepcion) existingSub.fechaRecepcion = fRecepcion;
      if (!existingSub.fechaValidez && fValidezRaw) existingSub.fechaValidez = fValidezRaw;
      if (!existingSub.fechaFabricacion && (item.fechaFabricacion || item.fechafabricacion)) {
        existingSub.fechaFabricacion = item.fechaFabricacion || item.fechafabricacion;
      }
    }

    if (esRegistroInventario) {
      const subObj = grupo.subLotesById.get(subKey);
      subObj.conteos[conteoNum] = cantNuevaNum;
      grupo.conteosBySub[conteoNum].set(subKey, cantNuevaNum);
    }
  });

  return Array.from(gruposMap.values()).map((grupo) => {
    const subLotes = Array.from(grupo.subLotesById.values());

    // Sub-lote con fechaRecepcion más reciente primero; desempate por idproductolote desc
    subLotes.sort((a, b) => {
      const tA = obtenerTimestampFecha(a.fechaRecepcion);
      const tB = obtenerTimestampFecha(b.fechaRecepcion);
      if (tB !== tA) return tB - tA;
      return (Number(b.idproductolote) || 0) - (Number(a.idproductolote) || 0);
    });

    // Stock del sistema: suma única por idproductolote (sin duplicar entre conteos)
    const stockSistema = subLotes.reduce(
      (sum, sub) => sum + (parseFloat(sub.cantidadExistencial) || 0),
      0
    );

    const calcConteo = (n) => {
      const mapN = grupo.conteosBySub[n];
      if (!mapN || mapN.size === 0) return null;
      let total = 0;
      mapN.forEach((val) => {
        total += parseFloat(val) || 0;
      });
      return total;
    };

    const conteo1 = calcConteo(1);
    const conteo2 = calcConteo(2);
    const conteo3 = calcConteo(3);

    const tieneConteo = {
      1: conteo1 !== null,
      2: conteo2 !== null,
      3: conteo3 !== null,
    };

    const conteosPorLote = {
      1: conteo1,
      2: conteo2,
      3: conteo3,
    };

    const ultimoConteo = tieneConteo[3] ? 3 : tieneConteo[2] ? 2 : tieneConteo[1] ? 1 : 0;
    const stockFisico =
      tieneConteo[3]
        ? conteo3
        : tieneConteo[2]
          ? conteo2
          : tieneConteo[1]
            ? conteo1
            : 0;

    // Actualizar cant_nueva de cada sublote con su último conteo registrado
    subLotes.forEach((sub) => {
      const ultimoValSub =
        sub.conteos[3] !== undefined
          ? sub.conteos[3]
          : sub.conteos[2] !== undefined
            ? sub.conteos[2]
            : sub.conteos[1] !== undefined
              ? sub.conteos[1]
              : 0;
      sub.cant_nueva = ultimoValSub;
      sub.cantNueva = String(ultimoValSub);
    });

    const diferencia = stockFisico - stockSistema;
    const tieneDiferencia = Math.abs(diferencia) > 0.0001;

    let cantInputInicial = '0';
    if (isEditMode) {
      const valorConteoActual = conteosPorLote[conteoActualNum];
      if (valorConteoActual !== null && valorConteoActual !== undefined) {
        cantInputInicial = String(valorConteoActual);
      } else if (conteoActualNum >= 2) {
        // En reconteo (C2/C3), dejar vacío si aún no se ha recontado este lote
        cantInputInicial = '';
      } else {
        cantInputInicial = '0';
      }
    }

    const { subLotesById, conteosBySub, _ultimoConteoMeta, _ultimoFechaMeta, ...resto } = grupo;

    return {
      ...resto,
      subLotes,
      cantidadExistencial: stockSistema,
      stockSistema,
      stockFisico,
      diferencia,
      tieneDiferencia,
      conteo1,
      conteo2,
      conteo3,
      conteosPorLote,
      tieneConteo,
      ultimoConteo,
      cantInput: cantInputInicial,
      cantNueva: cantInputInicial,
      isModified: false,
    };
  });
};

/**
 * Agrupa los lotes ya consolidados en tarjetas por producto para la lista de Droguería.
 * - Conteo 1 (soloConDiferencia = false): incluye todos los productos y todos sus lotes.
 * - Conteo 2 y 3 (soloConDiferencia = true): incluye los lotes que aún tienen diferencial de stock
 *   O que fueron registrados/corregidos en el conteoActual vigente (de modo que los productos nuevos
 *   o corregidos a diferencia 0 siguen visibles durante ese conteo y se ocultan al pasar al siguiente).
 *   Al entrar a Editar siempre se muestran todos los lotes del producto.
 */
export const agruparProductosVistaDrogueria = (
  rawList,
  { soloConDiferencia = true, conteoActual = 1 } = {}
) => {
  const lotesConsolidados = consolidarLotesDrogueria(rawList, {
    incluirProductoEnClave: true,
  });

  if (lotesConsolidados.length === 0) return [];

  const conteoActualNum = Math.min(Math.max(Number(conteoActual) || 1, 1), 3);
  const mapa = {};

  lotesConsolidados.forEach((lote) => {
    const key = `${lote.codigoBarra}_${lote.idproducto || ''}`;
    if (!mapa[key]) {
      mapa[key] = {
        key,
        codigobarra: lote.codigoBarra,
        idproducto: lote.idproducto,
        name: lote.descripcion || 'Sin descripción',
        usuario: lote.empleadoRegistro || 'Usuario',
        lotes: [],
        todosLosLotes: [],
        totalUnidades: 0,
        tieneAlgunLoteConDiferencia: false,
        tieneRegistroEnConteo: { 1: false, 2: false, 3: false },
        idaperturainventario: lote.idaperturainventario,
      };
    }

    if (lote.empleadoRegistro && mapa[key].usuario === 'Usuario') {
      mapa[key].usuario = lote.empleadoRegistro;
    }

    if (lote.tieneConteo[1]) mapa[key].tieneRegistroEnConteo[1] = true;
    if (lote.tieneConteo[2]) mapa[key].tieneRegistroEnConteo[2] = true;
    if (lote.tieneConteo[3]) mapa[key].tieneRegistroEnConteo[3] = true;

    const loteResumen = {
      key: lote.groupKey,
      numLote: lote.numeroLote,
      cantidad: lote.stockFisico,
      stockSistema: lote.stockSistema,
      diferencia: lote.diferencia,
      tieneDiferencia: lote.tieneDiferencia,
      conteo1: lote.conteo1,
      conteo2: lote.conteo2,
      conteo3: lote.conteo3,
      ultimoConteo: lote.ultimoConteo || 1,
      fechaValidez: lote.fechaValidez,
      fechaVencimiento: lote.fechaVencimiento,
      idproductolote: lote.subLotes[0]?.idproductolote ?? null,
    };

    mapa[key].todosLosLotes.push(loteResumen);

    if (lote.tieneDiferencia) {
      mapa[key].tieneAlgunLoteConDiferencia = true;
    }

    const mostrarLote =
      !soloConDiferencia ||
      lote.tieneDiferencia ||
      Boolean(lote.tieneConteo[conteoActualNum]);

    if (mostrarLote) {
      mapa[key].lotes.push(loteResumen);
      mapa[key].totalUnidades += lote.stockFisico;
    }
  });

  const productos = Object.values(mapa);
  if (soloConDiferencia) {
    return productos.filter((p) => p.lotes.length > 0);
  }
  return productos;
};
