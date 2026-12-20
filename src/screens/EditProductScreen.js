import { useState, useEffect, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, Modal,
  StyleSheet, Alert, ScrollView, ActivityIndicator, BackHandler
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import {
  getTomaInventario,
  insertTomaInventario,
  getTomaInventarioByBarcodeAndUbicacion,
  obtenerLotesGeneral,
  eliminarTomaInventario,
  getInventarioEstado,
  obtenerLotesProductoGeneral,
  obtenerInfoProductoGeneral,
} from '../services/api';

// 👇 OVERLAY (FUERA del componente)
function LoadingOverlay({ visible, texto, segundos }) {
  if (!visible) return null;
  const mm = String(Math.floor(segundos / 60)).padStart(2, '0');
  const ss = String(segundos % 60).padStart(2, '0');

  return (
    <View style={styles.loadingOverlay}>
      <View style={styles.loadingCard}>
        <ActivityIndicator size="large" color="#3498db" />
        <Text style={styles.loadingTitle}>{texto || 'Guardando...'}</Text>
        <Text style={styles.loadingTimer}>⏱️ {mm}:{ss}</Text>
      </View>
    </View>
  );
}

const normalizarFecha = (fecha) => {
  if (!fecha) return 'SIN_FECHA';
  try {
    const str = String(fecha).trim();
    const part = str.split('T')[0].split(' ')[0].trim();
    if (part.length === 10 && part.includes('-')) return part;
    const d = new Date(fecha);
    if (!isNaN(d.getTime())) {
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    }
    return part;
  } catch (e) {
    return String(fecha);
  }
};

const fechaParaApi = (fecha) => {
  if (!fecha) return null;
  const str = String(fecha).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}(T.*)?$/.test(str)) {
    return str.includes('T') ? str : `${str}T00:00:00`;
  }
  const d = new Date(fecha);
  if (!isNaN(d.getTime())) return d.toISOString();
  return null;
};

const obtenerTimestamp = (fecha) => {
  if (!fecha) return 0;
  try {
    const d = new Date(fecha);
    const t = d.getTime();
    return isNaN(t) ? 0 : t;
  } catch (e) {
    return 0;
  }
};

const pick = (obj, ...keys) => {
  if (!obj) return undefined;
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null) return obj[k];
  }
  return undefined;
};

const extraerPrecio = (obj) => {
  if (!obj) return 0;
  const v = obj.precio ?? obj.Precio ?? obj.precioc ?? obj.precioUnitario ?? obj.costo ?? 0;
  return parseFloat(v) || 0;
};

// ✅ "45" = 45 unidades, "1F4" = 1 caja + 4 sueltas
const parseCantidad = (str, multiplo) => {
  const s = String(str || '').trim().toUpperCase();
  if (!s) return 0;

  const partes = s.split('F');
  if (partes.length === 2) {
    const cajas = parseFloat(partes[0]) || 0;
    const sueltas = parseFloat(partes[1]) || 0;
    return cajas * (Number(multiplo) || 1) + sueltas;
  }
  return parseFloat(s) || 0;
};

// ✅ Pick de idaperturainventario (centralizado)
const APERTURA_KEYS = [
  'idaperturainventario',
  'idAperturaInventario',
  'IdAperturaInventario',
  'idapertura_inventario',
  'IDAPERTURAINVENTARIO',
  'apertura',
  'id_apertura',
];

const agruparLotesGeneral = (
  rawList,
  defaultSucursalId = 66,
  defaultSucursalNombre = 'Q. F. DROGUERIA',
  esPT = false
) => {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];

  const gruposMap = new Map();

  rawList.forEach((item, idx) => {
    const idProducto = String(
      item.idproducto || item.idProducto || item.idProductoGeneral || '0'
    ).trim();

    const numLote = String(
      item.tolote || item.numeroLote || item.numLote || item.lote || 'S/L'
    ).trim();

    const fValidezRaw =
      item.fechavalidez || item.fechaValidez || item.fecha_vencimiento || null;

    const fRecepcionRaw =
      item.fecharecepcion || item.fechaRecepcion || item.fecha_recepcion || null;

    const fRecepcionNorm = normalizarFecha(fRecepcionRaw);

    const idsucursal = String(
      item.idsucursal || item.idSucursal || defaultSucursalId
    ).trim();

    const idalmacen = String(
      item.idalmacen ?? item.idAlmacen ?? item.idtipoalmacen ?? ''
    ).trim();

    const groupKey = `${idProducto}__${numLote.toUpperCase()}__${fRecepcionNorm}__${idsucursal}__${idalmacen}`;

    const cantExistNum =
      parseFloat(
        item.cantidadExistencial ??
          item.cantExistencial ??
          item.cantidad ??
          0
      ) || 0;

    const precioNum = extraerPrecio(item);

    const subLoteObj = {
      key: `${item.idproductolote || item.idlote || idx}`,
      idproductolote: item.idproductolote || item.idlote,
      idalmacensucursal: item.idalmacensucursal,
      idalmacen: item.idalmacen ?? item.idAlmacen ?? item.idtipoalmacen,
      numeroLote: numLote,
      fechaRecepcion: fRecepcionRaw,
      fechaValidez: fValidezRaw,
      fechaFabricacion:
        item.fechafabricacion || item.fechaFabricacion || null,
      cantidadExistencial: cantExistNum,
      idsucursal: idsucursal,
      nombresucursal: item.nombresucursal || defaultSucursalNombre,
      ubicacion: item.ubicacion || '-',
      precio: precioNum,
    };

    if (!gruposMap.has(groupKey)) {
      gruposMap.set(groupKey, {
        key: groupKey,
        groupKey: groupKey,
        idproducto: idProducto,
        numeroLote: numLote,
        fechaValidez: fValidezRaw,
        fechaRecepcion: fRecepcionRaw,
        fechaFabricacion:
          item.fechafabricacion || item.fechaFabricacion || null,
        idalmacensucursal: item.idalmacensucursal,
        idalmacen: item.idalmacen ?? item.idAlmacen ?? item.idtipoalmacen,
        idsucursal: idsucursal,
        nombresucursal: item.nombresucursal || defaultSucursalNombre,
        cantidadExistencial: cantExistNum,
        precio: precioNum,
        subLotes: [subLoteObj],
        subLotesOcultos: [],
        cantInput: '',
        ubicacionInput: '',
        isModified: false,
        esDelScanner: false,
        cantidadRegistrada: 0,
        ubicacionesRegistradas: [],
        totalRegistrado: 0,
        ubicacionAgrupada: '',
      });
    } else {
      const grupo = gruposMap.get(groupKey);
      grupo.cantidadExistencial += cantExistNum;
      grupo.subLotes.push(subLoteObj);
      if (!grupo.precio || grupo.precio === 0) {
        grupo.precio = precioNum;
      }
    }
  });

  const grupos = Array.from(gruposMap.values());

  grupos.forEach((grupo) => {
    grupo.subLotes.sort((a, b) => {
      const tA = obtenerTimestamp(a.fechaRecepcion);
      const tB = obtenerTimestamp(b.fechaRecepcion);
      if (tB !== tA) return tB - tA;
      return (Number(b.idproductolote) || 0) - (Number(a.idproductolote) || 0);
    });

    if (esPT) {
      const masReciente = grupo.subLotes[0];
      if (masReciente) {
        grupo.fechaRecepcion = masReciente.fechaRecepcion;
        grupo.fechaValidez = masReciente.fechaValidez ?? grupo.fechaValidez;
        grupo.fechaFabricacion =
          masReciente.fechaFabricacion ?? grupo.fechaFabricacion;
      }
      grupo.subLotesOcultos = grupo.subLotes.slice(1);
    }
  });

  return grupos;
};

const detectarAdmin = (user) => {
  if (!user) return false;
  const rol = String(
    user.role || user.rol || user.tipoUsuario || user.perfil || user.nombreRol || ''
  ).toUpperCase();
  const idRol = Number(user.idrol || user.idRol || user.rolId || 0);
  return (
    user.esAdmin === true ||
    user.isAdmin === true ||
    rol.includes('ADMIN') ||
    rol.includes('SUPER') ||
    idRol === 1
  );
};

const SUCURSAL_ORVIT = 67;
const SUCURSAL_QF_ALMACEN = 22;
const ALMACEN_PRODUCTO_TERMINADO = 131;

export default function EditProductScreen({ route, navigation: navigationProp }) {
  const navigation = useNavigation() || navigationProp;

  const params = route?.params || {};
  const {
    barcode,
    ubicacion,
    isNew,
    user,
    esObligatorio,
    fromScanner,
    productoData,
    idaperturainventario,
    idtipoalmacen,
    inventarioActivo,
    conteoActual: conteoActualParam,
  } = params;

  const esAdmin = detectarAdmin(user);
  const conteoActual = Number(
    inventarioActivo?.conteo_actual ?? conteoActualParam ?? 1
  );

  const sucursalUsuario = Number(user?.sucursalId || 0);
  const esSucursalConTabs =
    sucursalUsuario === SUCURSAL_ORVIT || sucursalUsuario === SUCURSAL_QF_ALMACEN;

  const esInventarioPT =
    Number(inventarioActivo?.idtipoalmacen || idtipoalmacen || 0) ===
    ALMACEN_PRODUCTO_TERMINADO;

  const [tabActivo, setTabActivo] = useState('ORVIT');
  const [loteEscaneadoInfo, setLoteEscaneadoInfo] = useState(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [procesandoSegundos, setProcesandoSegundos] = useState(0);

  const [modalEditarVisible, setModalEditarVisible] = useState(false);
  const [loteEditando, setLoteEditando] = useState(null);
  const [inputCantidad, setInputCantidad] = useState('');
  const [inputUbicacion, setInputUbicacion] = useState('');

  const [modalLoteManualVisible, setModalLoteManualVisible] = useState(false);
  const [manualNumLote, setManualNumLote] = useState('');
  const [manualCantidad, setManualCantidad] = useState('');
  const [manualUbicacion, setManualUbicacion] = useState('');

  const [productoNoEncontrado, setProductoNoEncontrado] = useState(false);
  const [idProductoManual, setIdProductoManual] = useState('');
  const [buscandoPorId, setBuscandoPorId] = useState(false);

  const [product, setProduct] = useState({
    idProducto: '',
    descripcion: '',
    numLote: '',
    cantExistencial: '',
    fechaFabricacion: '',
    fechaValidez: '',
    fechaRecepcion: '',
    cant_Nueva: '',
    codigobarra: '',
    nombresucursal: '',
    sucursal_destino: '',
    ubicacion: '',
    multiplo: 1,
    precio: 0,
  });

  const [lotes, setLotes] = useState([]);
  const [loadingLotes, setLoadingLotes] = useState(false);
  const [filtroCantidad, setFiltroCantidad] = useState('CON_CANTIDAD');
  const [modoEditarReal, setModoEditarReal] = useState(false);

  const [lotesOrvit, setLotesOrvit] = useState([]);
  const [lotesQfAlmacen, setLotesQfAlmacen] = useState([]);
  const [loadingTabOrvit, setLoadingTabOrvit] = useState(false);
  const [loadingTabQf, setLoadingTabQf] = useState(false);

  const [lotesUnicos, setLotesUnicos] = useState([]);
  const [loadingTabUnico, setLoadingTabUnico] = useState(false);

  const scrollViewRef = useRef(null);
  const tableCardRef = useRef(null);
  const loteRowRefs = useRef({});
  const scrolledToLoteRef = useRef(false);

  useEffect(() => {
    let interval = null;
    if (saving) {
      setProcesandoSegundos(0);
      interval = setInterval(() => {
        setProcesandoSegundos((s) => s + 1);
      }, 1000);
    } else {
      setProcesandoSegundos(0);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [saving]);

  useEffect(() => {
    if (esObligatorio && lotes.length > 0) {
      const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
        Alert.alert('Atención', 'Debe guardar la cantidad antes de salir', [{ text: 'OK' }]);
        return true;
      });
      navigation.setOptions({ headerLeft: () => null, gestureEnabled: false });
      return () => backHandler.remove();
    } else {
      navigation?.setOptions?.({ headerLeft: undefined, gestureEnabled: true });
    }
  }, [esObligatorio, lotes.length, navigation]);

  useEffect(() => {
    loadInitialData();
  }, []);

  useEffect(() => {
    if (!fromScanner || modoEditarReal) return;
    if (!barcode) return;

    const idAlmacen = Number(idtipoalmacen || inventarioActivo?.idtipoalmacen || 0);

    if (idAlmacen === ALMACEN_PRODUCTO_TERMINADO) {
      cargarLotesTabPT(sucursalUsuario, user?.sucursalNombre || 'SUCURSAL', setLotesUnicos, setLoadingTabUnico);
    } else if (esSucursalConTabs) {
      cargarLotesTab(SUCURSAL_ORVIT, 'ALMACEN ORVIT', setLotesOrvit, setLoadingTabOrvit);
      cargarLotesTab(SUCURSAL_QF_ALMACEN, 'QF ALMACEN', setLotesQfAlmacen, setLoadingTabQf);
    } else {
      cargarLotesTab(
        sucursalUsuario,
        user?.sucursalNombre || 'SUCURSAL',
        setLotesUnicos,
        setLoadingTabUnico
      );
    }
  }, [fromScanner, modoEditarReal, barcode, esSucursalConTabs, sucursalUsuario, idtipoalmacen]);

  useEffect(() => {
    if (!fromScanner || modoEditarReal || !loteEscaneadoInfo) return;

    const lotesDelTab = esSucursalConTabs
      ? tabActivo === 'ORVIT'
        ? lotesOrvit
        : lotesQfAlmacen
      : lotesUnicos;

    if (!lotesDelTab || lotesDelTab.length === 0) return;

    const loteScan = lotesDelTab.find(
      (l) =>
        String(l.numeroLote).trim().toUpperCase() ===
          String(loteEscaneadoInfo.numLote).trim().toUpperCase() &&
        normalizarFecha(l.fechaRecepcion) ===
          normalizarFecha(loteEscaneadoInfo.fechaRecepcion)
    );

    if (loteScan) {
      const cant = parseFloat(loteScan.cantidadExistencial) || 0;
      setFiltroCantidad(cant > 0 ? 'CON_CANTIDAD' : 'SIN_CANTIDAD');
    } else {
      setFiltroCantidad('TODOS');
    }
  }, [
    lotesOrvit, lotesQfAlmacen, lotesUnicos, tabActivo,
    fromScanner, modoEditarReal, loteEscaneadoInfo, esSucursalConTabs,
  ]);

  const cargarLotesTabPT = async (
    idsucursal,
    nombreSucursal,
    setLotesFn,
    setLoadingFn,
    codigoOverride = null
  ) => {
    setLoadingFn(true);
    try {
      const codigoActual = codigoOverride || product.codigobarra || barcode;
      const res = await obtenerLotesProductoGeneral(codigoActual, 0, idsucursal);

      if (res && res.success && Array.isArray(res.data) && res.data.length > 0) {
        const lotesFiltrados = res.data.filter(
          (l) => String(l.idsucursal) === String(idsucursal)
        );
        const agrupados = agruparLotesGeneral(lotesFiltrados, idsucursal, nombreSucursal, true);
        setLotesFn(agrupados);
      }
    } catch (e) {
      console.error(`Error cargando lotes PT de ${nombreSucursal}:`, e);
      setLotesFn([]);
    } finally {
      setLoadingFn(false);
    }
  };

  const cargarLotesTab = async (idsucursal, nombreSucursal, setLotesFn, setLoadingFn) => {
    setLoadingFn(true);
    try {
      const res = await obtenerLotesGeneral(barcode, idsucursal, idtipoalmacen || inventarioActivo?.idtipoalmacen);

      if (res && res.success && Array.isArray(res.data) && res.data.length > 0) {
        const lotesFiltrados = res.data.filter(
          (l) => String(l.idsucursal) === String(idsucursal)
        );
        const agrupados = agruparLotesGeneral(lotesFiltrados, idsucursal, nombreSucursal, false);
        setLotesFn(agrupados);
      } else {
        setLotesFn([]);
      }
    } catch (e) {
      console.error(`Error cargando lotes de ${nombreSucursal}:`, e);
      setLotesFn([]);
    } finally {
      setLoadingFn(false);
    }
  };

  const formatDate = (dateString) => {
    if (!dateString) return '';
    const date = new Date(dateString);
    return date.toISOString().split('T')[0];
  };

  const loadLotes = async (codigoBarra, loteScanner = null, isEditMode = false, multiploOverride = 1) => {
    const idsucursal = user?.sucursalId;

    if (!codigoBarra) {
      setLotes([]);
      return;
    }

    setLoadingLotes(true);

    try {
      const todosLosRegistros = await getTomaInventario(null, idaperturainventario);

      const aperturaActiva = String(idaperturainventario ?? '').trim();

      // ✅ Resolver almacén del inventario activo
      let almacenInventario = String(
        inventarioActivo?.idtipoalmacen ?? idtipoalmacen ?? ''
      ).trim();

      if (!almacenInventario) {
        try {
          const estadoRes = await getInventarioEstado();
          const lista = Array.isArray(estadoRes?.data)
            ? estadoRes.data
            : Array.isArray(estadoRes)
            ? estadoRes
            : [estadoRes];
          const invActivo = lista.find(
            (inv) =>
              String(inv?.idaperturainventario ?? inv?.id ?? '') === aperturaActiva
          );
          if (invActivo) {
            almacenInventario = String(invActivo.idtipoalmacen ?? '').trim();
          }
        } catch (e) {}
      }

      // ✅ LOG: candidatos por código + su apertura
      const candidatosPorCodigo = (todosLosRegistros || []).filter((r) => {
        const codReg = String(
          pick(r, 'CodigoBarra', 'codigoBarra', 'codigobarra') || ''
        ).trim();
        return codReg === String(codigoBarra || '').trim();
      });

      console.log('🔎 FILTRO INVENTARIO →', {
        aperturaActiva,
        almacenInventario,
        candidatos: candidatosPorCodigo.map((r) => ({
          apertura: pick(r, ...APERTURA_KEYS),
          idsuc: pick(r, 'idsucursal_destino', 'idsucursal', 'id_sucursal_origen', 'idsucursal_logueado'),
          idalm: pick(r, 'idtipoalmacen', 'idTipoAlmacen', 'idalmacen'),
          cantNueva: pick(r, 'Cant_Nueva', 'cant_Nueva', 'cant_nueva', 'CANT_NUEVA', 'cantnueva'),
        })),
      });

      // ✅ Lista de almacenes del inventario (soporta "101,102,168")
      const almacenesInventarioList = String(almacenInventario || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      // ✅ FILTRO: por apertura + almacén (lista)
      const registrosProducto = candidatosPorCodigo.filter((r) => {
        const aperturaReg = String(pick(r, ...APERTURA_KEYS) ?? '').trim();
        if (aperturaActiva && aperturaReg && aperturaReg !== aperturaActiva) return false;

        const idAlm = String(
          pick(r, 'idtipoalmacen', 'idTipoAlmacen', 'idalmacen') || ''
        ).trim();
        if (almacenesInventarioList.length > 0 && idAlm && !almacenesInventarioList.includes(idAlm)) {
          return false;
        }

        return true;
      });

      const gruposMap = new Map();
      let multiploActual = Number(multiploOverride) || 1;

      if (multiploActual === 1) {
        try {
          const resLotes = await obtenerLotesProductoGeneral(codigoBarra, 0, idsucursal);
          if (resLotes && resLotes.success && resLotes.data.length > 0) {
            const primerLote = resLotes.data[0];
            if (primerLote.multiplo && Number(primerLote.multiplo) > 1) {
              multiploActual = Number(primerLote.multiplo);
              setProduct(prev => ({ ...prev, multiplo: multiploActual }));
            }
          }
        } catch (e) {}
      }

      let preciosPorLote = {};
      try {
        const resLotesCat = await obtenerLotesGeneral(
          codigoBarra,
          idsucursal,
          idtipoalmacen || inventarioActivo?.idtipoalmacen
        );
        if (resLotesCat && resLotesCat.success && Array.isArray(resLotesCat.data)) {
          resLotesCat.data.forEach((l) => {
            const numLoteCat = String(
              l.numeroLote || l.numLote || l.tolote || 'S/L'
            ).trim().toUpperCase();
            const p = extraerPrecio(l);
            if (p > 0) preciosPorLote[numLoteCat] = p;
          });
        }
      } catch (e) {}

      registrosProducto.forEach((reg, idx) => {
        const cantNueva =
          parseFloat(pick(reg, 'Cant_Nueva', 'cant_Nueva', 'cant_nueva', 'CANT_NUEVA', 'cantnueva') ?? 0) || 0;

        const ubicRaw = pick(reg, 'ubicacion', 'Ubicacion') || '';
        const ubic = ubicRaw && ubicRaw !== '-' ? String(ubicRaw).trim() : '';

        const numLote = String(
          pick(reg, 'NumLote', 'numLote', 'numeroLote', 'tolote') || 'S/L'
        ).trim();

        let precioReg = extraerPrecio(reg);
        if (precioReg === 0) {
          const numLoteUpper = numLote.toUpperCase();
          if (preciosPorLote[numLoteUpper]) {
            precioReg = preciosPorLote[numLoteUpper];
          }
        }

        const idToma =
          pick(reg, 'idtomainventario', 'idTomaInventario', 'IdTomaInventario') ||
          null;

        const idSucursalReg = String(
          pick(
            reg,
            'idsucursal_destino',
            'idsucursal',
            'id_sucursal_origen',
            'idsucursal_logueado'
          ) ||
          user?.sucursalId ||
          inventarioActivo?.idsucursal_inventario ||
          ''
        ).trim();

        const idAlmacenReg = String(
          pick(reg, 'idtipoalmacen', 'idTipoAlmacen', 'idalmacen') || ''
        ).trim();

        const autorOriginal = {
          idEmpleado: pick(
            reg,
            'IdEmpleado', 'idEmpleado', 'idempleado', 'IDEMPLEADO', 'id_empleado'
          ) || null,
          usuarioRegistro: pick(
            reg,
            'UsuarioRegistro', 'usuarioRegistro', 'usuarioregistro',
            'USUARIOREGISTRO', 'username', 'UserName'
          ) || '',
          empleadoRegistro: pick(
            reg,
            'EmpleadoRegistro', 'empleadoRegistro', 'empleadoregistro',
            'EMPLEADOREGISTRO', 'empleado'
          ) || '',
          idusuario: pick(
            reg,
            'idusuario', 'IdUsuario', 'IDUSUARIO', 'id_usuario'
          ) || null,
        };

        const fechaRecepRaw = pick(
          reg,
          'FechaRecepcion',
          'fechaRecepcion',
          'fecharecepcion'
        );
        const fRecepcionNorm = normalizarFecha(fechaRecepRaw);

        const conteoReg = Number(pick(reg, 'conteo') || 1);

        const groupKey = esInventarioPT
          ? `${numLote.toUpperCase()}__${idSucursalReg}__${idAlmacenReg}`
          : `${numLote.toUpperCase()}__${fRecepcionNorm}__${idSucursalReg}`;

        if (!gruposMap.has(groupKey)) {
          gruposMap.set(groupKey, {
            key: groupKey,
            groupKey: groupKey,
            idTomaInventario: idToma,
            idsTomaInventario: idToma ? [idToma] : [],
            numeroLote: numLote,
            fechaValidez: pick(reg, 'FechaValidez', 'fechaValidez') || null,
            fechaFabricacion:
              pick(reg, 'FechaFabricacion', 'fechaFabricacion') || null,
            fechaRecepcion: fechaRecepRaw || null,
            cantidadExistencial: 0,
            idsucursal: idSucursalReg,
            idalmacen: idAlmacenReg ? Number(idAlmacenReg) : null,
            nombresucursal:
              pick(reg, 'nombresucursal', 'nombresucursal_logueado') || '',
            precio: precioReg,
            cantInput: '',
            ubicacionInput: '',
            ubicacionAgrupada: '',
            isModified: false,
            esDelScanner: false,
            autorOriginal,
            subLotes: [],
            subLotesOcultos: [],
            cantidadRegistrada: 0,
            ubicacionesRegistradas: [],
            totalRegistrado: 0,
            tieneRegistroPropio: false,
          });
        }

        const grupo = gruposMap.get(groupKey);
        const cantExistReg = parseFloat(pick(reg, 'CantExistencial', 'cantExistencial') ?? 0) || 0;
        grupo.cantidadExistencial = Math.max(grupo.cantidadExistencial || 0, cantExistReg);

        if (idToma && !grupo.idsTomaInventario.includes(idToma)) {
          grupo.idsTomaInventario.push(idToma);
        }
        if (ubic && !grupo.ubicacionesRegistradas.includes(ubic)) {
          grupo.ubicacionesRegistradas.push(ubic);
        }

        grupo.subLotes.push({
          key: `sub-${idToma || idx}`,
          idTomaInventario: idToma,
          numeroLote: numLote,
          cantidadExistencial:
            parseFloat(pick(reg, 'CantExistencial', 'cantExistencial') ?? 0) || 0,
          fechaRecepcion: fechaRecepRaw || null,
          fechaValidez: pick(reg, 'FechaValidez', 'fechaValidez') || null,
          fechaFabricacion:
            pick(reg, 'FechaFabricacion', 'fechaFabricacion') || null,
          idsucursal: idSucursalReg,
          nombresucursal:
            pick(reg, 'nombresucursal', 'nombresucursal_logueado') || '',
          ubicacion: ubic,
          cantNueva,
          autorOriginal,
          conteo: conteoReg,
          precio: precioReg,
        });

        if (!grupo.precio || grupo.precio === 0) {
          grupo.precio = precioReg;
        }
      });

      const todosLosGrupos = Array.from(gruposMap.values());

      const userIdActual = String(user?.id ?? '');
      const usernameActual = String(user?.username ?? '').toUpperCase();

      todosLosGrupos.forEach((grupo) => {
        if (esInventarioPT) {
          grupo.subLotes.sort((a, b) => {
            const tA = obtenerTimestamp(a.fechaRecepcion);
            const tB = obtenerTimestamp(b.fechaRecepcion);
            if (tB !== tA) return tB - tA;
            return (Number(b.idTomaInventario) || 0) - (Number(a.idTomaInventario) || 0);
          });

          const masReciente = grupo.subLotes[0];
          if (masReciente) {
            grupo.fechaRecepcion = masReciente.fechaRecepcion;
            grupo.fechaValidez = masReciente.fechaValidez ?? grupo.fechaValidez;
            grupo.fechaFabricacion =
              masReciente.fechaFabricacion ?? grupo.fechaFabricacion;
            grupo.idTomaInventario = masReciente.idTomaInventario ?? grupo.idTomaInventario;
          }
          grupo.subLotesOcultos = grupo.subLotes.slice(1);
        }

        grupo.conteosPorLote = {
          1: grupo.subLotes.filter((s) => Number(s.conteo || 1) === 1).reduce((sum, s) => sum + (s.cantNueva || 0), 0),
          2: grupo.subLotes.filter((s) => Number(s.conteo || 1) === 2).reduce((sum, s) => sum + (s.cantNueva || 0), 0),
          3: grupo.subLotes.filter((s) => Number(s.conteo || 1) === 3).reduce((sum, s) => sum + (s.cantNueva || 0), 0),
        };

        const c1 = grupo.conteosPorLote[1];
        const c2 = grupo.conteosPorLote[2];
        const c3 = grupo.conteosPorLote[3];
        grupo.totalRegistrado = c3 > 0 ? c3 : c2 > 0 ? c2 : c1 > 0 ? c1 : 0;

        const ubicUnicas = [...new Set(grupo.ubicacionesRegistradas.filter(Boolean))];
        grupo.ubicacionAgrupada = ubicUnicas.length > 0 ? ubicUnicas.join('/') : '-';

        let cantUsuarioActual = 0;
        let ubicUsuarioActual = '';
        let tieneRegistroPropio = false;

        grupo.subLotes.forEach((sub) => {
          const esDelConteoActual = Number(sub.conteo || 1) === conteoActual;

          const idSub = String(sub.autorOriginal?.idEmpleado ?? sub.autorOriginal?.idusuario ?? '');
          const userSub = String(sub.autorOriginal?.usuarioRegistro ?? '').toUpperCase();
          const esDelUsuarioActual =
            (userIdActual && idSub === userIdActual) ||
            (usernameActual && userSub === usernameActual);

          if (esDelConteoActual && esDelUsuarioActual && (sub.cantNueva || 0) > 0) {
            tieneRegistroPropio = true;
            cantUsuarioActual += sub.cantNueva || 0;
            if (sub.ubicacion && !ubicUsuarioActual) {
              ubicUsuarioActual = sub.ubicacion;
            }
          }
        });

        grupo.tieneRegistroPropio = tieneRegistroPropio;

        if (tieneRegistroPropio && cantUsuarioActual > 0) {
          grupo.cantInput = String(cantUsuarioActual);
        } else {
          grupo.cantInput = '';
        }

        grupo.ubicacionInput = tieneRegistroPropio ? ubicUsuarioActual : '';
      });

      if (esSucursalConTabs) {
        const orvit = [];
        const qfAlmacen = [];

        todosLosGrupos.forEach((loteObj) => {
          const idSucursalReg = loteObj.idsucursal;
          const nombreSucursalReg = String(loteObj.nombresucursal || '').toUpperCase().trim();

          const esOrvit = idSucursalReg === '67' || nombreSucursalReg.includes('ORVIT');
          const esQfAlmacen = idSucursalReg === '22' || nombreSucursalReg.includes('ALMACEN');

          if (esOrvit) orvit.push(loteObj);
          else if (esQfAlmacen) qfAlmacen.push(loteObj);
          else {
            if (idsucursal === 67) orvit.push(loteObj);
            else qfAlmacen.push(loteObj);
          }
        });

        setLotesOrvit(orvit);
        setLotesQfAlmacen(qfAlmacen);
        setLotes([...orvit, ...qfAlmacen]);
      } else {
        setLotesUnicos(todosLosGrupos);
        setLotesOrvit([]);
        setLotesQfAlmacen([]);
        setLotes(todosLosGrupos);
      }
    } catch (error) {
      console.error('❌ [LOTES] Error en modo editar:', error);
    } finally {
      setLoadingLotes(false);
    }
    return;
  };

  const volverAInventory = (paramsExtra = {}) => {
    navigation.navigate('Inventory', {
      user,
      inventarioActivo: inventarioActivo || (idaperturainventario ? {
        idaperturainventario,
        idtipoalmacen: idtipoalmacen ?? null,
        estado: 'INICIADO',
        tipo: route.params?.tipoInventario || 'PARCIAL',
        idsucursal_inventario: String(user?.sucursalId || ''),
        nombre_sucursal_inventario: user?.sucursalNombre || '',
        conteo_actual: conteoActual,
      } : undefined),
      ...paramsExtra,
    });
  };

  const loadInitialData = async () => {
    setLoading(true);
    try {
      if (fromScanner && productoData) {
        const codigoBarraFinal = barcode || productoData.codigobarra || '';

        setLoteEscaneadoInfo({
          numLote: String(productoData.numLote || 'S/L').trim(),
          fechaRecepcion: normalizarFecha(productoData.fechaRecepcion),
        });

        const idSucursalDestinoScan = Number(productoData.idsucursal_destino || 0);

        if (esSucursalConTabs) {
          if (idSucursalDestinoScan === SUCURSAL_QF_ALMACEN) setTabActivo('QF_ALMACEN');
          else if (idSucursalDestinoScan === SUCURSAL_ORVIT) setTabActivo('ORVIT');
          else setTabActivo(sucursalUsuario === SUCURSAL_QF_ALMACEN ? 'QF_ALMACEN' : 'ORVIT');
        }

        setProduct({
          idProducto: productoData.idProducto?.toString() || '',
          descripcion: productoData.descripcion || '',
          numLote: productoData.numLote || '',
          cantExistencial: productoData.cantExistencial?.toString() || '',
          fechaFabricacion: productoData.fechaFabricacion ? formatDate(productoData.fechaFabricacion) : '',
          fechaValidez: productoData.fechaValidez ? formatDate(productoData.fechaValidez) : '',
          fechaRecepcion: productoData.fechaRecepcion ? formatDate(productoData.fechaRecepcion) : '',
          codigobarra: codigoBarraFinal,
          nombresucursal: productoData.nombresucursal || user?.sucursalNombre || '',
          sucursal_destino: productoData.sucursal_destino || '',
          ubicacion: '',
          cant_Nueva: '',
          multiplo: productoData.multiplo || 1,
          precio: extraerPrecio(productoData),
        });

        let yaExiste = false;
        try {
          const todosLosRegistros = await getTomaInventario(null, idaperturainventario);

          const aperturaActiva = String(idaperturainventario ?? '').trim();
          let almacenInv = String(
            inventarioActivo?.idtipoalmacen ?? idtipoalmacen ?? ''
          ).trim();

          if (!almacenInv) {
            try {
              const estadoRes = await getInventarioEstado();
              const lista = Array.isArray(estadoRes?.data)
                ? estadoRes.data
                : Array.isArray(estadoRes)
                ? estadoRes
                : [estadoRes];
              const invActivo = lista.find(
                (inv) =>
                  String(inv?.idaperturainventario ?? inv?.id ?? '') === aperturaActiva
              );
              if (invActivo) almacenInv = String(invActivo.idtipoalmacen ?? '').trim();
            } catch (e) {}
          }

          const candidatosPorCodigo = (todosLosRegistros || []).filter((r) => {
            const codReg = String(pick(r, 'CodigoBarra', 'codigoBarra', 'codigobarra') || '').trim();
            return codReg === String(codigoBarra || '').trim();
          });

          const registrosProducto = candidatosPorCodigo.filter((r) => {
            const aperturaReg = String(pick(r, ...APERTURA_KEYS) ?? '').trim();
            if (aperturaActiva && aperturaReg && aperturaReg !== aperturaActiva) return false;

            const idAlm = String(
              pick(r, 'idtipoalmacen', 'idTipoAlmacen', 'idalmacen') || ''
            ).trim();
            if (almacenInv && idAlm && idAlm !== almacenInv) return false;

            return true;
          });

          yaExiste = registrosProducto.length > 0;
        } catch (err) {}

        if (yaExiste) {
          setModoEditarReal(true);
          await loadLotes(codigoBarraFinal, null, true, productoData.multiplo || 1);
        } else {
          setModoEditarReal(false);
        }

        const esPTInit = Number(idtipoalmacen || inventarioActivo?.idtipoalmacen || 0) === ALMACEN_PRODUCTO_TERMINADO;
        const sinDatosProducto = !productoData.descripcion && !productoData.idProducto;
        if (esPTInit && sinDatosProducto) {
          setProductoNoEncontrado(true);
        }

        setLoading(false);
        return;
      }

      if (isNew && !fromScanner) {
        setProduct({
          idProducto: '', descripcion: '', numLote: '', cantExistencial: '',
          fechaFabricacion: '', fechaValidez: '', fechaRecepcion: '', cant_Nueva: '',
          codigobarra: barcode || '', nombresucursal: user?.sucursalNombre || '',
          sucursal_destino: '', ubicacion: '', multiplo: 1, precio: 0,
        });

        if (barcode) await loadLotes(barcode, null, false, 1);
        else setLotes([]);

        setModoEditarReal(false);
        setLoading(false);
        return;
      }

      const existingTake = await getTomaInventarioByBarcodeAndUbicacion(barcode, ubicacion);

      if (existingTake && existingTake.codigobarra) {
        setProduct({
          idProducto: existingTake.idProducto?.toString() || '',
          descripcion: existingTake.descripcion || '',
          numLote: existingTake.numLote || '',
          cantExistencial: existingTake.cantExistencial?.toString() || '',
          cant_Nueva: existingTake.cant_Nueva?.toString() || '',
          fechaFabricacion: existingTake.fechaFabricacion ? formatDate(existingTake.fechaFabricacion) : '',
          fechaValidez: existingTake.fechaValidez ? formatDate(existingTake.fechaValidez) : '',
          fechaRecepcion: existingTake.fechaRecepcion ? formatDate(existingTake.fechaRecepcion) : '',
          codigobarra: existingTake.codigobarra || barcode,
          nombresucursal: existingTake.nombresucursal || user?.sucursalNombre || '',
          sucursal_destino: existingTake.sucursal_destino || '',
          ubicacion: existingTake.ubicacion || '',
          multiplo: existingTake.multiplo || 1,
          precio: extraerPrecio(existingTake),
        });

        setModoEditarReal(true);
        await loadLotes(existingTake.codigobarra || barcode, null, true, existingTake.multiplo || 1);
      } else {
        Alert.alert('Error', 'No se encontró el producto');
        volverAInventory();
      }
    } catch (error) {
      console.error('❌ Error en loadInitialData:', error);
    } finally {
      setLoading(false);
    }
  };

  const reintentarConIdProducto = async () => {
    const idProd = String(idProductoManual || '').trim();
    if (!idProd) {
      Alert.alert('Atención', 'Ingresa el ID de producto');
      return;
    }

    setBuscandoPorId(true);
    try {
      const sucursalId = user?.sucursalId || 0;
      const res = await obtenerInfoProductoGeneral(idProd, 0, sucursalId);

      if (!res) {
        Alert.alert('❌ No encontrado', `No se encontró el producto con ID ${idProd}`);
        setBuscandoPorId(false);
        return;
      }

      const productFromCatalog = {
        ...res,
        codigobarra: res.codigoBarras || res.codigobarra || '',
        idProducto: res.idproducto ?? idProd,
        descripcion: res.descripcion,
        numLote: res.numeroLote || res.tolote || '',
        fechaRecepcion: res.fecharecepcion,
        fechaValidez: res.fechavalidez,
        fechaFabricacion: res.fechafabricacion || '1900-01-01T00:00:00',
      };

      const codigoParaUsar =
        productFromCatalog.codigobarra || String(productFromCatalog.idProducto);

      setProduct((prev) => ({
        ...prev,
        idProducto: productFromCatalog.idProducto?.toString() || prev.idProducto,
        descripcion: productFromCatalog.descripcion || prev.descripcion,
        numLote: productFromCatalog.numLote || prev.numLote,
        cantExistencial: productFromCatalog.cantExistencial?.toString() || prev.cantExistencial,
        fechaFabricacion: productFromCatalog.fechaFabricacion
          ? formatDate(productFromCatalog.fechaFabricacion)
          : prev.fechaFabricacion,
        fechaValidez: productFromCatalog.fechaValidez
          ? formatDate(productFromCatalog.fechaValidez)
          : prev.fechaValidez,
        fechaRecepcion: productFromCatalog.fechaRecepcion
          ? formatDate(productFromCatalog.fechaRecepcion)
          : prev.fechaRecepcion,
        codigobarra: codigoParaUsar || prev.codigobarra,
        nombresucursal: productFromCatalog.nombresucursal || prev.nombresucursal,
        multiplo: productFromCatalog.multiplo || prev.multiplo,
        precio: extraerPrecio(res),
      }));

      setLoteEscaneadoInfo({
        numLote: String(productFromCatalog.numLote || 'S/L').trim(),
        fechaRecepcion: normalizarFecha(productFromCatalog.fechaRecepcion),
      });

      setProductoNoEncontrado(false);

      await cargarLotesTabPT(
        sucursalId,
        user?.sucursalNombre || 'SUCURSAL',
        setLotesUnicos,
        setLoadingTabUnico,
        codigoParaUsar
      );

      Alert.alert('✅ Producto encontrado', `ID: ${productFromCatalog.idProducto}\n${productFromCatalog.descripcion || ''}`);
    } catch (e) {
      console.error('❌ Error buscando por idProducto:', e);
      Alert.alert('Error', 'No se pudo buscar el producto por ID');
    } finally {
      setBuscandoPorId(false);
    }
  };

  const abrirModalLoteManual = () => {
    setManualNumLote('');
    setManualCantidad('');
    setManualUbicacion('');
    setModalLoteManualVisible(true);
  };

  const guardarLoteManual = () => {
    const numLote = String(manualNumLote || '').trim();
    const cantStr = String(manualCantidad || '').trim();

    if (!numLote) {
      Alert.alert('Atención', 'Ingresa el número de lote');
      return;
    }
    if (!cantStr) {
      Alert.alert('Atención', 'Ingresa la cantidad');
      return;
    }

    const fechaRecepcionDefault = product.fechaRecepcion || null;
    const fechaValidezDefault = product.fechaValidez || null;
    const fechaFabricacionDefault = product.fechaFabricacion || null;

    const key = `MANUAL__${numLote.toUpperCase()}__${sucursalUsuario}__${ALMACEN_PRODUCTO_TERMINADO}`;

    const nuevoLote = {
      key,
      groupKey: key,
      idproducto: product.idProducto,
      numeroLote: numLote,
      fechaRecepcion: fechaRecepcionDefault,
      fechaValidez: fechaValidezDefault,
      fechaFabricacion: fechaFabricacionDefault,
      cantidadExistencial: 0,
      idsucursal: String(sucursalUsuario),
      idalmacen: ALMACEN_PRODUCTO_TERMINADO,
      nombresucursal: user?.sucursalNombre || 'SUCURSAL',
      precio: Number(product.precio) || 0,
      cantInput: cantStr,
      ubicacionInput: manualUbicacion || '',
      ubicacionAgrupada: '-',
      isModified: true,
      esDelScanner: false,
      esManual: true,
      autorOriginal: null,
      subLotes: [],
      subLotesOcultos: [],
      cantidadRegistrada: 0,
      ubicacionesRegistradas: [],
      totalRegistrado: 0,
      tieneRegistroPropio: false,
      conteosPorLote: { 1: 0, 2: 0, 3: 0 },
    };

    setLotesUnicos((prev) => [...prev, nuevoLote]);
    setLotes((prev) => [...prev, nuevoLote]);

    if (esSucursalConTabs) {
      if (tabActivo === 'ORVIT') {
        setLotesOrvit((prev) => [...prev, nuevoLote]);
      } else {
        setLotesQfAlmacen((prev) => [...prev, nuevoLote]);
      }
    }

    setModalLoteManualVisible(false);
    Alert.alert('✅ Lote agregado', `Lote ${numLote} agregado. Presiona Guardar para registrarlo.`);
  };

  const abrirModalEditar = (lote) => {
    setLoteEditando(lote);
    setInputCantidad(lote.cantInput || '');
    setInputUbicacion(lote.ubicacionInput || '');
    setModalEditarVisible(true);
  };

  const guardarModalEditar = () => {
    const updater = (prev) =>
      prev.map((l) => {
        if (l.key === loteEditando.key || l.groupKey === loteEditando.key) {
          return { ...l, cantInput: inputCantidad, ubicacionInput: inputUbicacion, isModified: true };
        }
        return l;
      });

    if (esSucursalConTabs) {
      if (tabActivo === 'ORVIT') setLotesOrvit(updater);
      else setLotesQfAlmacen(updater);
    } else {
      setLotesUnicos(updater);
    }
    setLotes(updater);
    setModalEditarVisible(false);
  };

  const handleTabChange = (nuevoTab) => {
    if (nuevoTab === tabActivo) return;
    setTabActivo(nuevoTab);
    setFiltroCantidad('CON_CANTIDAD');
    scrolledToLoteRef.current = false;
  };

  const invActivoParaVolver = inventarioActivo || (idaperturainventario ? {
    idaperturainventario, idtipoalmacen: idtipoalmacen ?? null, estado: 'INICIADO',
    tipo: route.params?.tipoInventario || 'PARCIAL',
    idsucursal_inventario: String(user?.sucursalId || ''),
    nombre_sucursal_inventario: user?.sucursalNombre || '', conteo_actual: conteoActual,
  } : undefined);

  const handleSave = async () => {
    const lotesAGuardar = esSucursalConTabs
      ? tabActivo === 'ORVIT' ? lotesOrvit : lotesQfAlmacen
      : lotesUnicos;

    if (!lotesAGuardar || lotesAGuardar.length === 0) {
      Alert.alert('Atención', 'No hay lotes para registrar');
      return;
    }

    setSaving(true);
    let exitoTotal = true;
    const errores = [];
    let idAperturaParaEnviar = idaperturainventario;

    const sucursalDelTab = esSucursalConTabs
      ? tabActivo === 'ORVIT' ? SUCURSAL_ORVIT : SUCURSAL_QF_ALMACEN
      : Number(user?.sucursalId || 0);

    const nombreSucursalDestino = esSucursalConTabs
      ? tabActivo === 'ORVIT' ? 'ALMACEN ORVIT' : 'QF ALMACEN'
      : user?.sucursalNombre || '';

    if (sucursalDelTab !== Number(user?.sucursalId)) {
      try {
        const estadoRes = await getInventarioEstado();
        const listaInventarios = Array.isArray(estadoRes?.data) ? estadoRes.data : Array.isArray(estadoRes) ? estadoRes : [estadoRes];
        const nombreSucursalBuscado = tabActivo === 'ORVIT' ? 'ALMACEN ORVIT' : 'Q. F. ALMACEN';

        const inventarioCruzado = listaInventarios.find((inv) => {
          if (!inv) return false;
          if (String(inv.estado || inv.Estado || '').toUpperCase() !== 'INICIADO') return false;
          const nombreInv = String(inv.nombre_sucursal_inventario || '').toUpperCase().trim();
          const nombreBuscado = nombreSucursalBuscado.toUpperCase().trim();
          return nombreInv === nombreBuscado || nombreInv.includes(nombreBuscado) || nombreBuscado.includes(nombreInv);
        });

        if (inventarioCruzado) {
          idAperturaParaEnviar = inventarioCruzado.idaperturainventario || inventarioCruzado.id || inventarioCruzado.IdAperturaInventario;
        } else {
          Alert.alert('⛔ Inventario Cerrado', `No se encontró un inventario activo en ${tabActivo === 'ORVIT' ? 'ALMACEN ORVIT' : 'QF ALMACEN'}.`);
          setSaving(false);
          return;
        }
      } catch (e) {
        Alert.alert('Error', 'No se pudo verificar el inventario de la sucursal destino.');
        setSaving(false);
        return;
      }
    }

    try {
      const lotesParaIterar = lotesAGuardar;
      const userIdActual = String(user?.id ?? '');
      const usernameActual = String(user?.username ?? '').toUpperCase();

      for (const lote of lotesParaIterar) {
        const cantInputStr = String(lote.cantInput ?? '').trim();
        const tieneCantidad = cantInputStr !== '';

        if (modoEditarReal && !lote.esManual) {
          const idsDelUsuarioMismoConteo = (lote.subLotes || [])
            .filter((sub) => {
              const conteoSub = Number(sub.conteo || 1);
              const idSub = String(sub.autorOriginal?.idEmpleado ?? sub.autorOriginal?.idusuario ?? '');
              const userSub = String(sub.autorOriginal?.usuarioRegistro ?? '').toUpperCase();
              const esDelUsuario = (userIdActual && idSub === userIdActual) || (usernameActual && userSub === usernameActual);
              return esDelUsuario && conteoSub === conteoActual;
            })
            .map((sub) => sub.idTomaInventario)
            .filter(Boolean);

          for (const id of idsDelUsuarioMismoConteo) {
            try { await eliminarTomaInventario(id); } catch (errDel) {}
          }
        }

        const multiploProducto = Number(product.multiplo) || 1;
        const cantNuevaFinal = parseCantidad(cantInputStr, multiploProducto);

        const ubicacionLote = lote.ubicacionInput && lote.ubicacionInput.trim() !== '' ? lote.ubicacionInput.trim() : '-';

        const precioDeSubLote = (lote.subLotes || []).find((s) => Number(s.precio) > 0)?.precio || 0;
        const precioLote =
          Number(lote.precio) ||
          Number(precioDeSubLote) ||
          Number(product.precio) ||
          0;

        const precioParaEnviar = cantNuevaFinal > 0 ? precioLote : 0;

        console.log('🔎 DEBUG PRECIO HANDLE SAVE →', {
          numLote: lote.numeroLote,
          lotePrecio: lote.precio,
          precioDeSubLote,
          productPrecio: product.precio,
          precioLote,
          precioParaEnviar,
          cantNuevaFinal,
          conteoActual,
        });

        const fechaRecepcionLote = fechaParaApi(
          lote.fechaRecepcion || product.fechaRecepcion || null
        );
        const fechaValidezLote = fechaParaApi(lote.fechaValidez || product.fechaValidez);
        const fechaFabricacionLote = fechaParaApi(lote.fechaFabricacion || product.fechaFabricacion);

        const payload = {
          codigobarra: product.codigobarra || '',
          descripcion: product.descripcion || '',
          producto: product.descripcion || '',
          numLote: lote.numeroLote || 'S/L',
          cantExistencial: Number(lote.cantidadExistencial) || 0,
          fechaFabricacion: fechaFabricacionLote,
          fechaValidez: fechaValidezLote,
          fechaRecepcion: fechaRecepcionLote,
          idProducto: product.idProducto || null,
          nombresucursal: lote.nombresucursal || product.nombresucursal || '',
          idsucursal: sucursalDelTab || 0,
          idsucursal_destino: sucursalDelTab || 0,
          sucursal_destino: nombreSucursalDestino || '',
          ubicacion: ubicacionLote,
          cant_Nueva: Number(cantNuevaFinal) || 0,
          idtipoalmacen: lote.idalmacen ?? null,
          precio: precioParaEnviar,
        };

        const res = await insertTomaInventario(payload, user, idAperturaParaEnviar, conteoActual);

        if (!(res?.Success === 1 || res?.success === true)) {
          const mensaje = res?.Message || res?.message || 'Error';
          if (!mensaje.includes('Ya existe el código de barras')) {
            exitoTotal = false;
            errores.push(`Lote ${lote.numeroLote}: ${mensaje}`);
          }
        }

        if (esInventarioPT && Array.isArray(lote.subLotesOcultos) && lote.subLotesOcultos.length > 0) {
          for (const oculto of lote.subLotesOcultos) {
            if (modoEditarReal && oculto.idTomaInventario) {
              try { await eliminarTomaInventario(oculto.idTomaInventario); } catch (errDel) {}
            }

            const fechaRecepcionOculto = fechaParaApi(
              oculto.fechaRecepcion ||
                lote.fechaRecepcion ||
                product.fechaRecepcion ||
                new Date().toISOString().split('T')[0]
            );
            const fechaValidezOculto = fechaParaApi(
              oculto.fechaValidez || product.fechaValidez
            );
            const fechaFabricacionOculto = fechaParaApi(
              oculto.fechaFabricacion || product.fechaFabricacion
            );

            const payloadOculto = {
              codigobarra: product.codigobarra || '',
              descripcion: product.descripcion || '',
              producto: product.descripcion || '',
              numLote: oculto.numeroLote || lote.numeroLote || 'S/L',
              cantExistencial:
                Number(oculto.cantidadExistencial ?? lote.cantidadExistencial) || 0,
              fechaFabricacion: fechaFabricacionOculto,
              fechaValidez: fechaValidezOculto,
              fechaRecepcion: fechaRecepcionOculto,
              idProducto: product.idProducto || null,
              nombresucursal:
                oculto.nombresucursal ||
                lote.nombresucursal ||
                product.nombresucursal ||
                '',
              idsucursal: sucursalDelTab || 0,
              idsucursal_destino: sucursalDelTab || 0,
              sucursal_destino: nombreSucursalDestino || '',
              ubicacion: '-',
              cant_Nueva: 0,
              idtipoalmacen: oculto.idalmacen ?? lote.idalmacen ?? null,
              precio: 0,
            };

            const resOculto = await insertTomaInventario(
              payloadOculto,
              user,
              idAperturaParaEnviar,
              conteoActual
            );

            if (!(resOculto?.Success === 1 || resOculto?.success === true)) {
              const mensaje = resOculto?.Message || resOculto?.message || 'Error';
              if (!mensaje.includes('Ya existe el código de barras')) {
                exitoTotal = false;
                errores.push(`Lote oculto ${oculto.numeroLote || lote.numeroLote}: ${mensaje}`);
              }
            }
          }
        }
      }

      if (exitoTotal) {
        Alert.alert('✅ Éxito', `Producto(s) registrado(s) correctamente en el conteo ${conteoActual}`);
        navigation.navigate('Inventory', { user, actualizarLista: true, inventarioActivo: invActivoParaVolver });
      } else {
        Alert.alert('⚠️ Advertencia', 'Algunos lotes no pudieron guardarse:\n' + errores.join('\n'));
      }
    } catch (error) {
      console.error('❌ Error al guardar:', error);
      Alert.alert('Error', 'Ocurrió un error al guardar: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    navigation.navigate('Inventory', { user, inventarioActivo: invActivoParaVolver });
  };

  const formatFechaValidez = (fecha) => {
    if (!fecha) return null;
    try {
      const dateStr = String(fecha).split('T')[0].split(' ')[0];
      const parts = dateStr.split('-');
      if (parts.length === 3 && parts[0].length === 4) {
        const [yyyy, mm, dd] = parts;
        return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`;
      }
      const d = new Date(fecha);
      if (!isNaN(d.getTime())) {
        const dd = String(d.getDate()).padStart(2, '0');
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const yyyy = d.getFullYear();
        return `${dd}/${mm}/${yyyy}`;
      }
    } catch (e) {}
    return String(fecha);
  };

  let lotesAMostrar = lotes;
  if (fromScanner || modoEditarReal) {
    if (esSucursalConTabs) {
      lotesAMostrar = tabActivo === 'ORVIT' ? lotesOrvit : lotesQfAlmacen;
    } else {
      lotesAMostrar = lotesUnicos;
    }
  }

  const esLoteEscaneado = (lote) => {
    return (
      loteEscaneadoInfo &&
      String(lote.numeroLote).trim().toUpperCase() === String(loteEscaneadoInfo.numLote).trim().toUpperCase() &&
      normalizarFecha(lote.fechaRecepcion) === normalizarFecha(loteEscaneadoInfo.fechaRecepcion)
    );
  };

  const lotesFiltrados = lotesAMostrar.filter((lote) => {
    if (esLoteEscaneado(lote)) return true;
    const cantExistencial = parseFloat(lote.cantidadExistencial) || 0;
    if (filtroCantidad === 'CON_CANTIDAD') return cantExistencial > 0;
    if (filtroCantidad === 'SIN_CANTIDAD') return cantExistencial <= 0;
    return true;
  });

  useEffect(() => {
    if (!fromScanner || !loteEscaneadoInfo) return;
    if (scrolledToLoteRef.current) return;
    if (lotesFiltrados.length === 0) return;

    const loteScan = lotesFiltrados.find((l) => esLoteEscaneado(l));
    if (!loteScan) return;

    const key = loteScan.key || loteScan.groupKey;
    const rowRef = loteRowRefs.current[key];
    const scrollRef = scrollViewRef.current;
    const cardRef = tableCardRef.current;

    if (!rowRef || !scrollRef || !cardRef) return;

    rowRef.measureLayout(cardRef, (x, y) => {
        cardRef.measureLayout(scrollRef, (cx, cy) => {
            const targetY = Math.max(0, cy + y - 80);
            scrollRef.scrollTo({ y: targetY, animated: true });
            scrolledToLoteRef.current = true;
          }, () => {}
        );
      }, () => {}
    );
  }, [lotesFiltrados, fromScanner, loteEscaneadoInfo, tabActivo]);

  if (loading) {
    return (
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color="#3498db" />
        <Text style={styles.loadingText}>Cargando producto...</Text>
      </View>
    );
  }

  const isTabLoading = esSucursalConTabs
    ? tabActivo === 'ORVIT' ? loadingTabOrvit : loadingTabQf
    : loadingTabUnico;

  return (
    <ScrollView ref={scrollViewRef} style={styles.container}>
      <Text style={styles.title}>
        {modoEditarReal ? `✏️ Editar Producto (Conteo ${conteoActual})` : fromScanner ? `📷 Nuevo Producto (Conteo ${conteoActual})` : isNew ? `📝 Nuevo Producto (Conteo ${conteoActual})` : `✏️ Editar Producto (Conteo ${conteoActual})`}
      </Text>

      <View style={styles.badgeContainer}>
        <Text style={styles.badgeText}>📷 Código: {product.codigobarra} · 🔁 Conteo {conteoActual}</Text>
      </View>

      {productoNoEncontrado && (
        <View style={styles.card}>
          <Text style={styles.label}>🔎 Producto no encontrado por código de barras</Text>
          <Text style={{ fontSize: 12, color: '#7f8c8d', marginBottom: 8 }}>
            Ingresa el ID de producto para buscar en la misma API (solo PT):
          </Text>
          <TextInput
            style={styles.input}
            value={idProductoManual}
            onChangeText={setIdProductoManual}
            placeholder="ID Producto"
            keyboardType="numeric"
          />
          <TouchableOpacity
            style={[styles.button, { backgroundColor: '#3498db', marginTop: 10 }]}
            onPress={reintentarConIdProducto}
            disabled={buscandoPorId}
          >
            <Text style={styles.buttonText}>
              {buscandoPorId ? 'Buscando...' : '🔍 Buscar por ID Producto'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.label}>🆔 ID Producto</Text>
        <TextInput style={[styles.input, styles.disabledInput]} value={product.idProducto} editable={false} />

        <Text style={styles.label}>📝 Sucursal Origen</Text>
        <TextInput style={[styles.input, styles.disabledInput]} value={product.nombresucursal} editable={false} />

        <Text style={styles.label}>🚚 Sucursal Destino</Text>
        <TextInput style={[styles.input, styles.disabledInput]} value={product.sucursal_destino} editable={false} />

        <Text style={styles.label}>📝 Descripción *</Text>
        <TextInput style={[styles.input, styles.textArea]} value={product.descripcion} onChangeText={(text) => setProduct({ ...product, descripcion: text })} multiline numberOfLines={3} />

        <Text style={styles.label}>🔢 Número de Lote (del producto escaneado)</Text>
        <TextInput style={[styles.input, styles.disabledInput]} value={product.numLote} editable={false} />

        <Text style={styles.sectionTitle}>📅 Información adicional (opcional)</Text>

        <Text style={styles.label}>🏭 Fecha de Fabricación</Text>
        <TextInput style={styles.input} value={product.fechaFabricacion} onChangeText={(text) => setProduct({ ...product, fechaFabricacion: text })} placeholder="YYYY-MM-DD" />

        <Text style={styles.label}>⏰ Fecha de Validez</Text>
        <TextInput style={styles.input} value={product.fechaValidez} onChangeText={(text) => setProduct({ ...product, fechaValidez: text })} placeholder="YYYY-MM-DD" />

        <Text style={styles.label}>📅 Fecha de Recepción</Text>
        <TextInput style={styles.input} value={product.fechaRecepcion} onChangeText={(text) => setProduct({ ...product, fechaRecepcion: text })} placeholder="YYYY-MM-DD" />
      </View>

      <View ref={tableCardRef} style={styles.tableCard}>
        <Text style={styles.tableTitle}>📦 Lotes del Producto (Conteo {conteoActual})</Text>

        {(fromScanner || modoEditarReal) && esSucursalConTabs && (
          <View style={{ flexDirection: 'row', backgroundColor: '#e0e0e0', borderRadius: 8, overflow: 'hidden', marginBottom: 12 }}>
            <TouchableOpacity style={{ flex: 1, paddingVertical: 10, alignItems: 'center', backgroundColor: tabActivo === 'ORVIT' ? '#3498db' : 'transparent' }} onPress={() => handleTabChange('ORVIT')}>
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: tabActivo === 'ORVIT' ? '#fff' : '#7f8c8d' }}>🏬 ORVIT ({lotesOrvit.length})</Text>
            </TouchableOpacity>
            <TouchableOpacity style={{ flex: 1, paddingVertical: 10, alignItems: 'center', backgroundColor: tabActivo === 'QF_ALMACEN' ? '#3498db' : 'transparent' }} onPress={() => handleTabChange('QF_ALMACEN')}>
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: tabActivo === 'QF_ALMACEN' ? '#fff' : '#7f8c8d' }}>🏬 QF ALMACEN ({lotesQfAlmacen.length})</Text>
            </TouchableOpacity>
          </View>
        )}

        {esInventarioPT && (
          <TouchableOpacity
            style={[styles.button, { backgroundColor: '#8e44ad', marginBottom: 12 }]}
            onPress={abrirModalLoteManual}
          >
            <Text style={styles.buttonText}>➕ Agregar lote manual</Text>
          </TouchableOpacity>
        )}

        <View style={styles.filterContainer}>
          <TouchableOpacity style={[styles.filterTab, filtroCantidad === 'CON_CANTIDAD' && styles.filterTabActive]} onPress={() => setFiltroCantidad('CON_CANTIDAD')}>
            <Text style={[styles.filterTabText, filtroCantidad === 'CON_CANTIDAD' && styles.filterTabTextActive]}>Con cantidad</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.filterTab, filtroCantidad === 'SIN_CANTIDAD' && styles.filterTabActive]} onPress={() => setFiltroCantidad('SIN_CANTIDAD')}>
            <Text style={[styles.filterTabText, filtroCantidad === 'SIN_CANTIDAD' && styles.filterTabTextActive]}>Sin Cantidad</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.filterTab, filtroCantidad === 'TODOS' && styles.filterTabActive]} onPress={() => setFiltroCantidad('TODOS')}>
            <Text style={[styles.filterTabText, filtroCantidad === 'TODOS' && styles.filterTabTextActive]}>Todos</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.tableHeader}>
          <Text style={[styles.headerCell, styles.colLote]}>Lote</Text>
          <Text style={[styles.headerCell, styles.colCantidad]}>Cant.</Text>
          <Text style={[styles.headerCell, styles.colUbicacion]}>Ubicación</Text>
          <Text style={[styles.headerCell, styles.colNoEdit]}>C1</Text>
          <Text style={[styles.headerCell, styles.colNoEdit]}>C2</Text>
          <Text style={[styles.headerCell, styles.colNoEdit]}>C3</Text>
          <Text style={[styles.headerCell, styles.colNoEdit]}>Ubic. Agrup.</Text>
        </View>

        {loadingLotes || isTabLoading ? (
          <View style={styles.emptyTable}>
            <ActivityIndicator size="small" color="#3498db" />
            <Text style={[styles.emptyTableText, { marginTop: 8 }]}>Cargando lotes...</Text>
          </View>
        ) : lotesFiltrados.length === 0 ? (
          <View style={styles.emptyTable}>
            <Text style={styles.emptyTableText}>
              {lotesAMostrar.length === 0 ? 'No se encontraron lotes para este producto' : filtroCantidad === 'CON_CANTIDAD' ? 'No hay lotes con cantidad > 0' : filtroCantidad === 'SIN_CANTIDAD' ? 'No hay lotes con cantidad en 0' : 'Sin lotes para mostrar'}
            </Text>
            {lotesAMostrar.length === 0 && (
              <TouchableOpacity style={styles.volverButton} onPress={() => navigation.navigate('Inventory', { user, inventarioActivo: invActivoParaVolver })}>
                <Text style={styles.volverButtonText}>← Volver al inventario</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          lotesFiltrados.map((lote, index) => {
            const esElLoteEscaneado = esLoteEscaneado(lote);
            const rowKey = lote.key || lote.groupKey;
            const ubicAgrupada = lote.ubicacionAgrupada || '-';

            return (
              <TouchableOpacity
                key={rowKey}
                ref={(ref) => { loteRowRefs.current[rowKey] = ref; }}
                style={[
                  styles.tableRow,
                  index % 2 === 1 && styles.tableRowAlt,
                  esElLoteEscaneado && styles.tableRowHighlight,
                  lote.esManual && { backgroundColor: '#f3e8ff' },
                ]}
                onPress={() => abrirModalEditar(lote)}
                activeOpacity={0.7}
              >
                <View style={styles.colLote}>
                  <Text style={[styles.loteText, esElLoteEscaneado && { color: '#155724' }]}>
                    {lote.numeroLote}
                  </Text>
                  {lote.esManual && (
                    <Text style={{ fontSize: 9, color: '#8e44ad', fontWeight: 'bold' }}>
                      MANUAL
                    </Text>
                  )}
                  {formatFechaValidez(lote.fechaValidez) ? (
                    <Text style={styles.vencimientoText}>📅 {formatFechaValidez(lote.fechaValidez)}</Text>
                  ) : null}
                </View>

                <View style={styles.colCantidad}>
                  <Text style={[styles.ajustarInput, esElLoteEscaneado && styles.ajustarInputHighlight, { textAlignVertical: 'center', paddingTop: 5 }]}>
                    {lote.cantInput || '0'}
                  </Text>
                  {product.multiplo > 1 && (
                    <Text style={{ fontSize: 9, color: '#7f8c8d', textAlign: 'center', marginTop: 2 }}>
                      x{product.multiplo}
                    </Text>
                  )}
                </View>

                <View style={styles.colUbicacion}>
                  <Text style={styles.ubicacionInputLote}>
                    {lote.ubicacionInput || '-'}
                  </Text>
                </View>

                <View style={styles.colNoEdit}>
                  <Text style={[styles.noEditText, styles.totalText]}>
                    {lote.conteosPorLote?.[1] || 0}
                  </Text>
                </View>
                <View style={styles.colNoEdit}>
                  <Text style={[styles.noEditText, styles.totalText]}>
                    {lote.conteosPorLote?.[2] || 0}
                  </Text>
                </View>
                <View style={styles.colNoEdit}>
                  <Text style={[styles.noEditText, styles.totalText]}>
                    {lote.conteosPorLote?.[3] || 0}
                  </Text>
                </View>
                <View style={styles.colNoEdit}>
                  <Text style={styles.noEditText}>
                    {ubicAgrupada}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })
        )}

        {!loadingLotes && lotesAMostrar.length > 0 && (
          <View style={styles.resumenContainer}>
            <Text style={styles.resumenText}>
              Total: {lotesAMostrar.length} lote(s) · Mostrando: {lotesFiltrados.length}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.buttonRow}>
        <TouchableOpacity style={[styles.button, styles.cancelButton]} onPress={handleCancel}>
          <Text style={styles.buttonText}>Cancelar</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.button, styles.saveButton]} onPress={handleSave} disabled={saving}>
          <Text style={styles.buttonText}>
            {saving ? 'Guardando...' : `💾 Guardar (Conteo ${conteoActual})`}
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.bottomSpace} />

      <Modal visible={modalEditarVisible} transparent={true} animationType="fade" onRequestClose={() => setModalEditarVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Editar Lote</Text>
            <Text style={{ textAlign: 'center', marginBottom: 10, color: '#64748b', fontWeight: 'bold' }}>{loteEditando?.numeroLote}</Text>

            <Text style={styles.label}>Cantidad (Ej: 1F4 o 45):</Text>
            <TextInput
              style={styles.modalInput}
              value={inputCantidad}
              onChangeText={(text) => {
                setInputCantidad(
                  String(text).toUpperCase().replace(/[^0-9.F]/g, '')
                );
              }}
              placeholder="0"
              autoFocus
              keyboardType="default"
            />

            <Text style={styles.label}>Ubicación:</Text>
            <TextInput
              style={styles.modalInput}
              value={inputUbicacion}
              onChangeText={setInputUbicacion}
              placeholder="-"
            />

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 20 }}>
              <TouchableOpacity style={[styles.button, { backgroundColor: '#95a5a6', flex: 1 }]} onPress={() => setModalEditarVisible(false)}>
                <Text style={styles.buttonText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.button, { backgroundColor: '#27ae60', flex: 1 }]} onPress={guardarModalEditar}>
                <Text style={styles.buttonText}>Aceptar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={modalLoteManualVisible} transparent={true} animationType="fade" onRequestClose={() => setModalLoteManualVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>➕ Agregar Lote Manual</Text>

            <Text style={styles.label}>Número de Lote *</Text>
            <TextInput
              style={styles.modalInput}
              value={manualNumLote}
              onChangeText={setManualNumLote}
              placeholder="Ej: 2510070"
              autoFocus
            />

            <Text style={styles.label}>Cantidad * (Ej: 1F4 o 10)</Text>
            <TextInput
              style={styles.modalInput}
              value={manualCantidad}
              onChangeText={(text) => setManualCantidad(text.toUpperCase())}
              placeholder="0"
              keyboardType="default"
            />

            <Text style={styles.label}>Ubicación</Text>
            <TextInput
              style={styles.modalInput}
              value={manualUbicacion}
              onChangeText={setManualUbicacion}
              placeholder="-"
            />

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 20 }}>
              <TouchableOpacity style={[styles.button, { backgroundColor: '#95a5a6', flex: 1 }]} onPress={() => setModalLoteManualVisible(false)}>
                <Text style={styles.buttonText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.button, { backgroundColor: '#27ae60', flex: 1 }]} onPress={guardarLoteManual}>
                <Text style={styles.buttonText}>Agregar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <LoadingOverlay
        visible={saving}
        texto="Guardando producto..."
        segundos={procesandoSegundos}
      />

    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5', padding: 15 },
  centerContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingText: { marginTop: 10, color: '#7f8c8d' },
  title: { fontSize: 22, fontWeight: 'bold', marginBottom: 15, color: '#2c3e50', textAlign: 'center' },
  badgeContainer: { backgroundColor: '#34495e', padding: 10, borderRadius: 8, marginBottom: 15, alignItems: 'center' },
  badgeText: { color: '#fff', fontSize: 14, fontWeight: 'bold' },
  card: { backgroundColor: '#fff', borderRadius: 10, padding: 15, marginBottom: 20, elevation: 2 },
  label: { fontSize: 14, fontWeight: 'bold', color: '#2c3e50', marginTop: 10, marginBottom: 5 },
  sectionTitle: { fontSize: 16, fontWeight: 'bold', color: '#2c3e50', marginTop: 20, marginBottom: 10, paddingBottom: 5, borderBottomWidth: 1, borderBottomColor: '#ddd' },
  input: { borderWidth: 1, borderColor: '#ddd', borderRadius: 8, padding: 12, fontSize: 16, backgroundColor: '#fff' },
  disabledInput: { backgroundColor: '#f5f5f5', color: '#999' },
  textArea: { height: 80, textAlignVertical: 'top' },
  tableCard: { backgroundColor: '#fff', borderRadius: 10, padding: 12, marginBottom: 20, elevation: 2, borderWidth: 1, borderColor: '#e2e8f0' },
  tableTitle: { fontSize: 15, fontWeight: 'bold', color: '#2c3e50', marginBottom: 10, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: '#eee' },
  filterContainer: { flexDirection: 'row', backgroundColor: '#f1f5f9', borderRadius: 8, padding: 3, marginBottom: 12, borderWidth: 1, borderColor: '#e2e8f0' },
  filterTab: { flex: 1, paddingVertical: 7, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  filterTabActive: { backgroundColor: '#3498db', elevation: 1 },
  filterTabText: { fontSize: 12, fontWeight: '600', color: '#64748b', textAlign: 'center' },
  filterTabTextActive: { color: '#fff', fontWeight: 'bold' },
  tableHeader: { flexDirection: 'row', backgroundColor: '#2c3e50', borderRadius: 6, paddingVertical: 8, paddingHorizontal: 6, alignItems: 'center' },
  headerCell: { color: '#fff', fontWeight: 'bold', fontSize: 11, textAlign: 'center' },
  tableRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 6, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  tableRowAlt: { backgroundColor: '#f8fafc' },
  tableRowHighlight: { backgroundColor: '#d4edda', borderLeftWidth: 4, borderLeftColor: '#28a745' },
  colLote: { flex: 1.3, paddingRight: 6, justifyContent: 'center' },
  colCantidad: { flex: 0.9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  colNoEdit: { flex: 0.9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  noEditText: { fontSize: 11, fontWeight: 'bold', color: '#2c3e50', textAlign: 'center', backgroundColor: '#ecf0f1', paddingVertical: 5, paddingHorizontal: 4, borderRadius: 6, width: '100%' },
  totalText: { color: '#27ae60', backgroundColor: '#e8f5e9' },
  colUbicacion: { flex: 1.2, paddingLeft: 4, alignItems: 'center', justifyContent: 'center' },
  loteText: { fontSize: 11, fontWeight: 'bold', color: '#334155', flexWrap: 'wrap' },
  vencimientoText: { fontSize: 9, color: '#64748b', marginTop: 2, fontWeight: '500' },
  ajustarInput: { borderWidth: 1.5, borderColor: '#27ae60', borderRadius: 6, paddingVertical: 5, paddingHorizontal: 4, fontSize: 13, fontWeight: 'bold', textAlign: 'center', backgroundColor: '#fff', width: '100%', color: '#27ae60' },
  ajustarInputHighlight: { borderColor: '#155724', backgroundColor: '#e8f5e9' },
  ubicacionInputLote: { borderWidth: 1.5, borderColor: '#3498db', borderRadius: 6, paddingVertical: 5, paddingHorizontal: 4, fontSize: 12, textAlign: 'center', backgroundColor: '#fff', width: '100%', color: '#2c3e50' },
  emptyTable: { padding: 20, alignItems: 'center' },
  emptyTableText: { color: '#94a3b8', fontSize: 13, fontStyle: 'italic', textAlign: 'center' },
  volverButton: { marginTop: 15, paddingVertical: 10, paddingHorizontal: 20, backgroundColor: '#95a5a6', borderRadius: 8 },
  volverButtonText: { color: '#fff', fontWeight: 'bold', fontSize: 14 },
  resumenContainer: { marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#eee', alignItems: 'center' },
  resumenText: { fontSize: 11, color: '#64748b', fontWeight: '600' },
  buttonRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, marginBottom: 30 },
  button: { flex: 1, padding: 15, borderRadius: 10, alignItems: 'center' },
  saveButton: { backgroundColor: '#27ae60' },
  cancelButton: { backgroundColor: '#95a5a6' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  bottomSpace: { height: 30 },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' },
  modalContent: { backgroundColor: '#fff', borderRadius: 12, padding: 20, width: '85%', elevation: 5 },
  modalTitle: { fontSize: 18, fontWeight: 'bold', color: '#2c3e50', textAlign: 'center', marginBottom: 5 },
  modalInput: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, padding: 10, fontSize: 16, marginBottom: 15 },

  loadingOverlay: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 9999,
    elevation: 9999,
  },
  loadingCard: {
    backgroundColor: '#fff',
    padding: 25,
    borderRadius: 14,
    alignItems: 'center',
    minWidth: 220,
    maxWidth: '80%',
    elevation: 10,
  },
  loadingTitle: {
    marginTop: 12,
    fontSize: 15,
    fontWeight: 'bold',
    color: '#2c3e50',
    textAlign: 'center',
  },
  loadingTimer: {
    marginTop: 8,
    fontSize: 14,
    color: '#7f8c8d',
    fontWeight: '600',
  },
});