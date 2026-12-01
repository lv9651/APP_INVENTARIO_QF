import { useState, useEffect, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity,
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
} from '../services/api';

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

const agruparLotesGeneral = (
  rawList,
  defaultSucursalId = 66,
  defaultSucursalNombre = 'Q. F. DROGUERIA'
) => {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];

  const gruposMap = new Map();

  rawList.forEach((item, idx) => {
    const idProducto = String(item.idproducto || item.idProducto || '0').trim();
    const numLote = String(item.numeroLote || item.numLote || 'S/L').trim();
    const fValidezRaw = item.fechavalidez || item.fechaValidez || null;
    const fValidezNorm = normalizarFecha(fValidezRaw);

    const fRecepcionRaw = item.fecharecepcion || item.fechaRecepcion || null;
    const fRecepcionNorm = normalizarFecha(fRecepcionRaw);

    const idsucursal = String(item.idsucursal || defaultSucursalId).trim();

    const groupKey = `${idProducto}__${numLote.toUpperCase()}__${fRecepcionNorm}__${idsucursal}`;

    const cantExistNum =
      parseFloat(item.cantidadExistencial ?? item.cantExistencial ?? 0) || 0;

    const subLoteObj = {
      key: `${item.idproductolote || idx}`,
      idproductolote: item.idproductolote,
      idalmacensucursal: item.idalmacensucursal,
      numeroLote: numLote,
      fechaRecepcion: fRecepcionRaw,
      fechaValidez: fValidezRaw,
      fechaFabricacion: item.fechafabricacion || item.fechaFabricacion || null,
      cantidadExistencial: cantExistNum,
      idsucursal: idsucursal,
      nombresucursal: item.nombresucursal || defaultSucursalNombre,
      ubicacion: item.ubicacion || '-',
    };

    if (!gruposMap.has(groupKey)) {
      gruposMap.set(groupKey, {
        key: groupKey,
        groupKey: groupKey,
        idproducto: idProducto,
        numeroLote: numLote,
        fechaValidez: fValidezRaw,
        fechaRecepcion: fRecepcionRaw,
        fechaFabricacion: item.fechafabricacion || item.fechaFabricacion || null,
        idalmacensucursal: item.idalmacensucursal,
        idsucursal: idsucursal,
        nombresucursal: item.nombresucursal || defaultSucursalNombre,
        cantidadExistencial: cantExistNum,
        subLotes: [subLoteObj],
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
  } = params;

  const esAdmin = detectarAdmin(user);

  const [tabActivo, setTabActivo] = useState('ORVIT');
  const [loteEscaneadoInfo, setLoteEscaneadoInfo] = useState(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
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
  });

  const [lotes, setLotes] = useState([]);
  const [loadingLotes, setLoadingLotes] = useState(false);
  const [filtroCantidad, setFiltroCantidad] = useState('CON_CANTIDAD');
  const [modoEditarReal, setModoEditarReal] = useState(false);

  const [lotesOrvit, setLotesOrvit] = useState([]);
  const [lotesQfAlmacen, setLotesQfAlmacen] = useState([]);
  const [loadingTabOrvit, setLoadingTabOrvit] = useState(false);
  const [loadingTabQf, setLoadingTabQf] = useState(false);

  const scrollViewRef = useRef(null);
  const tableCardRef = useRef(null);
  const loteRowRefs = useRef({});
  const scrolledToLoteRef = useRef(false);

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

    cargarLotesTab(67, 'ALMACEN ORVIT', setLotesOrvit, setLoadingTabOrvit);
    cargarLotesTab(22, 'QF ALMACEN', setLotesQfAlmacen, setLoadingTabQf);
  }, [fromScanner, modoEditarReal, barcode]);

  useEffect(() => {
    if (!fromScanner || modoEditarReal || !loteEscaneadoInfo) return;

    const lotesDelTab = tabActivo === 'ORVIT' ? lotesOrvit : lotesQfAlmacen;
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
    lotesOrvit,
    lotesQfAlmacen,
    tabActivo,
    fromScanner,
    modoEditarReal,
    loteEscaneadoInfo,
  ]);

  const cargarLotesTab = async (idsucursal, nombreSucursal, setLotesFn, setLoadingFn) => {
    setLoadingFn(true);
    try {
      const res = await obtenerLotesGeneral(
        barcode,
        idsucursal,
        idtipoalmacen || inventarioActivo?.idtipoalmacen
      );
      if (res && res.success && Array.isArray(res.data) && res.data.length > 0) {
        const agrupados = agruparLotesGeneral(res.data, idsucursal, nombreSucursal);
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

  const loadLotes = async (codigoBarra, loteScanner = null, isEditMode = false) => {
    const idsucursal = user?.sucursalId;

    if (!codigoBarra) {
      setLotes([]);
      return;
    }

    setLoadingLotes(true);

    if (isEditMode) {
      try {
        // 🆕 Traemos TODOS los registros para agrupar cantidades de todos los usuarios
        const todosLosRegistros = await getTomaInventario(null);

        const registrosProducto = (todosLosRegistros || []).filter((r) => {
          const codReg = String(
            pick(r, 'CodigoBarra', 'codigoBarra', 'codigobarra') || ''
          ).trim();
          const codBuscar = String(codigoBarra || '').trim();
          return codReg === codBuscar;
        });

        const gruposMap = new Map();

        registrosProducto.forEach((reg, idx) => {
          const cantNueva =
            parseFloat(pick(reg, 'Cant_Nueva', 'cant_Nueva', 'cant_nueva') ?? 0) || 0;

          const ubicRaw = pick(reg, 'ubicacion', 'Ubicacion') || '';
          const ubic = ubicRaw && ubicRaw !== '-' ? String(ubicRaw).trim() : '';

          const numLote = String(
            pick(reg, 'NumLote', 'numLote', 'numeroLote') || 'S/L'
          ).trim();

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
            ) || ''
          ).trim();

          const nombreSucursalReg = String(
            pick(reg, 'nombresucursal', 'nombresucursal_logueado', 'sucursal_destino') || ''
          )
            .toUpperCase()
            .trim();

          const autorOriginal = {
            idEmpleado: pick(reg, 'IdEmpleado', 'idEmpleado', 'idempleado') || null,
            usuarioRegistro:
              pick(reg, 'UsuarioRegistro', 'usuarioRegistro', 'username') || '',
            empleadoRegistro:
              pick(reg, 'EmpleadoRegistro', 'empleadoRegistro', 'empleado') || '',
            idusuario: pick(reg, 'idusuario', 'IdUsuario') || null,
          };

          const fechaRecepRaw = pick(
            reg,
            'FechaRecepcion',
            'fechaRecepcion',
            'fecharecepcion'
          );
          const fRecepcionNorm = normalizarFecha(fechaRecepRaw);

          const groupKey = `${numLote.toUpperCase()}__${fRecepcionNorm}__${idSucursalReg}`;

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
              nombresucursal:
                pick(reg, 'nombresucursal', 'nombresucursal_logueado') || '',
              cantInput: '',
              ubicacionInput: '',
              ubicacionAgrupada: '',
              isModified: false,
              esDelScanner: false,
              autorOriginal,
              subLotes: [],
              cantidadRegistrada: 0,
              ubicacionesRegistradas: [],
              totalRegistrado: 0,
              tieneRegistroPropio: false,
            });
          }

          const grupo = gruposMap.get(groupKey);
          grupo.cantidadExistencial +=
            parseFloat(pick(reg, 'CantExistencial', 'cantExistencial') ?? 0) || 0;
          grupo.cantidadRegistrada += cantNueva;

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
          });
        });

        const todosLosGrupos = Array.from(gruposMap.values());

        const userIdActual = String(user?.id ?? '');
        const usernameActual = String(user?.username ?? '').toUpperCase();

        todosLosGrupos.forEach((grupo) => {
          // Total agrupado (suma de todos los usuarios) -> Cant. Agrup.
          grupo.totalRegistrado = grupo.cantidadRegistrada;

          const ubicUnicas = [
            ...new Set(grupo.ubicacionesRegistradas.filter(Boolean)),
          ];
          // Ubic. Agrup. = todas las ubicaciones de todos los usuarios
          grupo.ubicacionAgrupada =
            ubicUnicas.length > 0 ? ubicUnicas.join('/') : '-';

          // 🆕 Input Cant. / Ubicación = SOLO lo registrado por el usuario actual.
          // Si el usuario no tiene registros propios en este grupo, el input queda
          // vacío para que él escriba su cantidad/ubicación nueva.
          let cantUsuarioActual = 0;
          let ubicUsuarioActual = '';
          let tieneRegistroPropio = false;

          grupo.subLotes.forEach((sub) => {
            const idSub = String(
              sub.autorOriginal?.idEmpleado ?? sub.autorOriginal?.idusuario ?? ''
            );
            const userSub = String(
              sub.autorOriginal?.usuarioRegistro ?? ''
            ).toUpperCase();

            const esDelUsuario =
              (userIdActual && idSub === userIdActual) ||
              (usernameActual && userSub === usernameActual);

            if (esDelUsuario) {
              tieneRegistroPropio = true;
              cantUsuarioActual += sub.cantNueva || 0;
              if (sub.ubicacion && !ubicUsuarioActual) {
                ubicUsuarioActual = sub.ubicacion;
              }
            }
          });

          grupo.tieneRegistroPropio = tieneRegistroPropio;

          // Input Cant.: solo tu cantidad si tienes registro; si no, vacío.
          grupo.cantInput =
            tieneRegistroPropio && cantUsuarioActual > 0
              ? String(cantUsuarioActual)
              : '';

          // Input Ubicación: tu ubicación si tienes registro; si no, vacío.
          grupo.ubicacionInput = tieneRegistroPropio ? ubicUsuarioActual : '';
        });

        const orvit = [];
        const qfAlmacen = [];

        todosLosGrupos.forEach((loteObj) => {
          const idSucursalReg = loteObj.idsucursal;
          const nombreSucursalReg = String(loteObj.nombresucursal || '')
            .toUpperCase()
            .trim();

          const esOrvit =
            idSucursalReg === '67' || nombreSucursalReg.includes('ORVIT');
          const esQfAlmacen =
            idSucursalReg === '22' || nombreSucursalReg.includes('ALMACEN');

          if (esOrvit) {
            orvit.push(loteObj);
          } else if (esQfAlmacen) {
            qfAlmacen.push(loteObj);
          } else {
            if (idsucursal === 67) orvit.push(loteObj);
            else qfAlmacen.push(loteObj);
          }
        });

        setLotesOrvit(orvit);
        setLotesQfAlmacen(qfAlmacen);
        setLotes([...orvit, ...qfAlmacen]);
      } catch (error) {
        console.error('❌ [LOTES] Error en modo editar:', error);
        setLotes([]);
        setLotesOrvit([]);
        setLotesQfAlmacen([]);
      } finally {
        setLoadingLotes(false);
      }
      return;
    }

    if (!idsucursal) {
      setLotes([]);
      setLoadingLotes(false);
      return;
    }

    try {
      const idtipoalmacenLocal =
        route?.params?.inventarioActivo?.idtipoalmacen ||
        route?.params?.idtipoalmacen ||
        null;
      const res = await obtenerLotesGeneral(
        codigoBarra,
        idsucursal,
        idtipoalmacenLocal
      );

      let agrupados = [];
      if (res && res.success && Array.isArray(res.data) && res.data.length > 0) {
        agrupados = agruparLotesGeneral(
          res.data,
          idsucursal,
          user?.sucursalNombre
        );
      }

      setLotes(agrupados);
    } catch (error) {
      console.error('❌ [LOTES] Error:', error);
      setLotes([]);
    } finally {
      setLoadingLotes(false);
    }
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

        const idSucursalDestinoScan = Number(
          productoData.idsucursal_destino || 0
        );
        if (idSucursalDestinoScan === 22) {
          setTabActivo('QF_ALMACEN');
        } else if (idSucursalDestinoScan === 67) {
          setTabActivo('ORVIT');
        } else {
          if (user?.sucursalId === 22) setTabActivo('QF_ALMACEN');
          else setTabActivo('ORVIT');
        }

        setProduct({
          idProducto: productoData.idProducto?.toString() || '',
          descripcion: productoData.descripcion || '',
          numLote: productoData.numLote || '',
          cantExistencial: productoData.cantExistencial?.toString() || '',
          fechaFabricacion: productoData.fechaFabricacion
            ? formatDate(productoData.fechaFabricacion)
            : '',
          fechaValidez: productoData.fechaValidez
            ? formatDate(productoData.fechaValidez)
            : '',
          fechaRecepcion: productoData.fechaRecepcion
            ? formatDate(productoData.fechaRecepcion)
            : '',
          codigobarra: codigoBarraFinal,
          nombresucursal:
            productoData.nombresucursal || user?.sucursalNombre || '',
          sucursal_destino: productoData.sucursal_destino || '',
          ubicacion: '',
          cant_Nueva: '',
        });

        let yaExiste = false;
        try {
          const todosLosRegistros = await getTomaInventario(null);
          const registrosProducto = (todosLosRegistros || []).filter((r) => {
            const codReg = String(
              pick(r, 'CodigoBarra', 'codigoBarra', 'codigobarra') || ''
            ).trim();
            const codBuscar = String(codigoBarraFinal).trim();
            return codReg === codBuscar;
          });
          yaExiste = registrosProducto.length > 0;
        } catch (err) {
          console.error('❌ [EDIT] Error verificando registros:', err);
        }

        if (yaExiste) {
          setModoEditarReal(true);
          await loadLotes(codigoBarraFinal, null, true);
        } else {
          setModoEditarReal(false);
        }

        setLoading(false);
        return;
      }

      if (isNew && !fromScanner) {
        setProduct({
          idProducto: '',
          descripcion: '',
          numLote: '',
          cantExistencial: '',
          fechaFabricacion: '',
          fechaValidez: '',
          fechaRecepcion: '',
          cant_Nueva: '',
          codigobarra: barcode || '',
          nombresucursal: user?.sucursalNombre || '',
          sucursal_destino: '',
          ubicacion: '',
        });

        if (barcode) {
          await loadLotes(barcode, null, false);
        } else {
          setLotes([]);
        }

        setModoEditarReal(false);
        setLoading(false);
        return;
      }

      const existingTake = await getTomaInventarioByBarcodeAndUbicacion(
        barcode,
        ubicacion
      );

      if (existingTake && existingTake.codigobarra) {
        setProduct({
          idProducto: existingTake.idProducto?.toString() || '',
          descripcion: existingTake.descripcion || '',
          numLote: existingTake.numLote || '',
          cantExistencial: existingTake.cantExistencial?.toString() || '',
          cant_Nueva: existingTake.cant_Nueva?.toString() || '',
          fechaFabricacion: existingTake.fechaFabricacion
            ? formatDate(existingTake.fechaFabricacion)
            : '',
          fechaValidez: existingTake.fechaValidez
            ? formatDate(existingTake.fechaValidez)
            : '',
          fechaRecepcion: existingTake.fechaRecepcion
            ? formatDate(existingTake.fechaRecepcion)
            : '',
          codigobarra: existingTake.codigobarra || barcode,
          nombresucursal:
            existingTake.nombresucursal || user?.sucursalNombre || '',
          sucursal_destino: existingTake.sucursal_destino || '',
          ubicacion: existingTake.ubicacion || '',
        });

        setModoEditarReal(true);
        await loadLotes(existingTake.codigobarra || barcode, null, true);
      } else {
        Alert.alert('Error', 'No se encontró el producto');
        if (navigation?.canGoBack?.()) {
          navigation.goBack();
        } else {
          navigation?.navigate('Inventory', {
            user,
            inventarioActivo: invActivoParaVolver,
          });
        }
      }
    } catch (error) {
      console.error('❌ Error en loadInitialData:', error);
      Alert.alert('Error', 'No se pudo cargar la información');
    } finally {
      setLoading(false);
    }
  };

  // 🆕 Actualiza el tab activo para que el input refleje el cambio en modo edición
  // y también en modo scanner. Mantiene `lotes` sincronizado por compatibilidad.
  const handleCantidadChange = (text, keyOrGroupKey) => {
    const updater = (prev) =>
      prev.map((l) =>
        l.key === keyOrGroupKey || l.groupKey === keyOrGroupKey
          ? { ...l, cantInput: text, isModified: true }
          : l
      );

    if (tabActivo === 'ORVIT') {
      setLotesOrvit(updater);
    } else {
      setLotesQfAlmacen(updater);
    }

    setLotes(updater);
  };

  const handleUbicacionChange = (text, keyOrGroupKey) => {
    const updater = (prev) =>
      prev.map((l) =>
        l.key === keyOrGroupKey || l.groupKey === keyOrGroupKey
          ? { ...l, ubicacionInput: text, isModified: true }
          : l
      );

    if (tabActivo === 'ORVIT') {
      setLotesOrvit(updater);
    } else {
      setLotesQfAlmacen(updater);
    }

    setLotes(updater);
  };

  const handleTabChange = (nuevoTab) => {
    if (nuevoTab === tabActivo) return;
    setTabActivo(nuevoTab);
    setFiltroCantidad('CON_CANTIDAD');
    scrolledToLoteRef.current = false;
  };

  const invActivoParaVolver =
    inventarioActivo ||
    (idaperturainventario
      ? {
          idaperturainventario,
          idtipoalmacen: idtipoalmacen ?? null,
          estado: 'INICIADO',
          tipo: route.params?.tipoInventario || 'PARCIAL',
          idsucursal_inventario: String(user?.sucursalId || ''),
          nombre_sucursal_inventario: user?.sucursalNombre || '',
        }
      : undefined);

  const handleSave = async () => {
    const lotesAGuardar =
      fromScanner && !modoEditarReal
        ? tabActivo === 'ORVIT'
          ? lotesOrvit
          : lotesQfAlmacen
        : tabActivo === 'ORVIT'
        ? lotesOrvit
        : lotesQfAlmacen;

    if (!lotesAGuardar || lotesAGuardar.length === 0) {
      Alert.alert('Atención', 'No hay lotes para registrar');
      return;
    }

    setSaving(true);
    let exitoTotal = true;
    const errores = [];

    let idAperturaParaEnviar = idaperturainventario;
    const sucursalDelTab = tabActivo === 'ORVIT' ? 67 : 22;

    if (sucursalDelTab !== Number(user?.sucursalId)) {
      try {
        const estadoRes = await getInventarioEstado();
        const listaInventarios = Array.isArray(estadoRes?.data)
          ? estadoRes.data
          : Array.isArray(estadoRes)
          ? estadoRes
          : [estadoRes];

        const nombreSucursalBuscado =
          tabActivo === 'ORVIT' ? 'ALMACEN ORVIT' : 'Q. F. ALMACEN';

        const inventarioCruzado = listaInventarios.find((inv) => {
          if (!inv) return false;
          const estado = String(inv.estado || inv.Estado || '').toUpperCase();
          if (estado !== 'INICIADO') return false;

          const nombreInv = String(inv.nombre_sucursal_inventario || '')
            .toUpperCase()
            .trim();
          const nombreBuscado = nombreSucursalBuscado.toUpperCase().trim();

          return (
            nombreInv === nombreBuscado ||
            nombreInv.includes(nombreBuscado) ||
            nombreBuscado.includes(nombreInv)
          );
        });

        if (inventarioCruzado) {
          idAperturaParaEnviar =
            inventarioCruzado.idaperturainventario ||
            inventarioCruzado.id ||
            inventarioCruzado.IdAperturaInventario;
        } else {
          Alert.alert(
            '⛔ Inventario Cerrado',
            `No se encontró un inventario activo en ${
              tabActivo === 'ORVIT' ? 'ALMACEN ORVIT' : 'QF ALMACEN'
            }.\n\nVerifica que el inventario esté abierto e "INICIADO".`
          );
          setSaving(false);
          return;
        }
      } catch (e) {
        Alert.alert(
          'Error',
          'No se pudo verificar el inventario de la sucursal destino.'
        );
        setSaving(false);
        return;
      }
    }

    try {
      if (modoEditarReal) {
        const userIdActual = String(user?.id ?? '');
        const usernameActual = String(user?.username ?? '').toUpperCase();

        for (const lote of lotesAGuardar) {
          const cantInputStr = String(lote.cantInput ?? '').trim();
          const tieneCantidad =
            cantInputStr !== '' && !isNaN(parseFloat(cantInputStr));

          // Si el usuario no escribió nada y no tenía registro propio, no hace nada
          if (!tieneCantidad && !lote.tieneRegistroPropio) {
            continue;
          }

          // IDs a eliminar: solo los del usuario actual (o del autor original si admin)
          let idsAEliminar = [];

          const idsDelUsuario = (lote.subLotes || [])
            .filter((sub) => {
              const idSub = String(
                sub.autorOriginal?.idEmpleado ?? sub.autorOriginal?.idusuario ?? ''
              );
              const userSub = String(
                sub.autorOriginal?.usuarioRegistro ?? ''
              ).toUpperCase();
              return (
                (userIdActual && idSub === userIdActual) ||
                (usernameActual && userSub === usernameActual)
              );
            })
            .map((sub) => sub.idTomaInventario)
            .filter(Boolean);

          if (idsDelUsuario.length > 0) {
            idsAEliminar = idsDelUsuario;
          } else if (esAdmin && !lote.tieneRegistroPropio) {
            // Admin corrigiendo un grupo sin registros propios:
            // elimina los del autor original solo si va a reinsertar
            idsAEliminar = (lote.idsTomaInventario || []).filter(Boolean);
          }

          for (const id of idsAEliminar) {
            try {
              await eliminarTomaInventario(id);
            } catch (errDel) {
              console.error('   ❌ Error eliminando:', id, errDel);
            }
          }

          const cantNueva = tieneCantidad ? parseFloat(cantInputStr) : 0;
          const ubicacionLote =
            lote.ubicacionInput && lote.ubicacionInput.trim() !== ''
              ? lote.ubicacionInput.trim()
              : '-';

          const payload = {
            codigobarra: product.codigobarra,
            descripcion: product.descripcion,
            numLote: lote.numeroLote,
            cantExistencial: lote.cantidadExistencial,
            fechaFabricacion:
              lote.fechaFabricacion || product.fechaFabricacion || '',
            fechaValidez: lote.fechaValidez || product.fechaValidez || '',
            fechaRecepcion:
              lote.fechaRecepcion || product.fechaRecepcion || '',
            idProducto: product.idProducto,
            nombresucursal: lote.nombresucursal || product.nombresucursal,
            idsucursal: sucursalDelTab,
            idsucursal_destino: sucursalDelTab,
            sucursal_destino:
              tabActivo === 'ORVIT' ? 'ALMACEN ORVIT' : 'QF ALMACEN',
            ubicacion: ubicacionLote,
            cant_Nueva: cantNueva,
          };

          // Insertar SIEMPRE con el usuario logueado: así la cantidad queda
          // registrada a nombre del usuario actual (no del autor original).
          const res = await insertTomaInventario(
            payload,
            user,
            idAperturaParaEnviar
          );

          const isSuccess = res?.Success === 1 || res?.success === true;
          const mensaje = res?.Message || res?.message || 'Error';

          if (
            !isSuccess &&
            !mensaje.includes('Ya existe el código de barras')
          ) {
            exitoTotal = false;
            errores.push(`Lote ${lote.numeroLote}: ${mensaje}`);
          }
        }
      } else {
        for (const lote of lotesAGuardar) {
          const cantNueva =
            lote.cantInput !== '' && !isNaN(parseFloat(lote.cantInput))
              ? parseFloat(lote.cantInput)
              : 0;
          const ubicacionLote =
            lote.ubicacionInput && lote.ubicacionInput.trim() !== ''
              ? lote.ubicacionInput.trim()
              : '-';

          const payload = {
            codigobarra: product.codigobarra,
            descripcion: product.descripcion,
            numLote: lote.numeroLote,
            cantExistencial: lote.cantidadExistencial,
            fechaFabricacion:
              lote.fechaFabricacion || product.fechaFabricacion || '',
            fechaValidez: lote.fechaValidez || product.fechaValidez || '',
            fechaRecepcion:
              lote.fechaRecepcion || product.fechaRecepcion || '',
            idProducto: product.idProducto,
            nombresucursal: lote.nombresucursal || product.nombresucursal,
            idsucursal: sucursalDelTab,
            idsucursal_destino: sucursalDelTab,
            sucursal_destino:
              tabActivo === 'ORVIT' ? 'ALMACEN ORVIT' : 'QF ALMACEN',
            ubicacion: ubicacionLote,
            cant_Nueva: cantNueva,
          };

          const res = await insertTomaInventario(
            payload,
            user,
            idAperturaParaEnviar
          );

          const isSuccess = res?.Success === 1 || res?.success === true;
          const mensaje = res?.Message || res?.message || 'Error';

          if (
            !isSuccess &&
            !mensaje.includes('Ya existe el código de barras')
          ) {
            exitoTotal = false;
            errores.push(`Lote ${lote.numeroLote}: ${mensaje}`);
          }
        }
      }

      if (exitoTotal) {
        Alert.alert('✅ Éxito', 'Producto(s) registrado(s) correctamente');
        navigation.navigate('Inventory', {
          user,
          actualizarLista: true,
          inventarioActivo: invActivoParaVolver,
        });
      } else {
        Alert.alert(
          '⚠️ Advertencia',
          'Algunos lotes no pudieron guardarse:\n' + errores.join('\n')
        );
      }
    } catch (error) {
      console.error('❌ Error al guardar:', error);
      Alert.alert('Error', 'Ocurrió un error al guardar: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    const lotesAGuardar = tabActivo === 'ORVIT' ? lotesOrvit : lotesQfAlmacen;

    if (esObligatorio && lotesAGuardar.length > 0) {
      Alert.alert('Atención', 'Debe guardar la cantidad antes de salir');
    } else {
      navigation.navigate('Inventory', {
        user,
        inventarioActivo: invActivoParaVolver,
      });
    }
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
    } catch (e) {
      console.log('Error formateando fecha validez:', e);
    }
    return String(fecha);
  };

  let lotesAMostrar = lotes;
  if (fromScanner || modoEditarReal) {
    lotesAMostrar = tabActivo === 'ORVIT' ? lotesOrvit : lotesQfAlmacen;
  }

  const esLoteEscaneado = (lote) => {
    return (
      loteEscaneadoInfo &&
      String(lote.numeroLote).trim().toUpperCase() ===
        String(loteEscaneadoInfo.numLote).trim().toUpperCase() &&
      normalizarFecha(lote.fechaRecepcion) ===
        normalizarFecha(loteEscaneadoInfo.fechaRecepcion)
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

    rowRef.measureLayout(
      cardRef,
      (x, y) => {
        cardRef.measureLayout(
          scrollRef,
          (cx, cy) => {
            const targetY = Math.max(0, cy + y - 80);
            scrollRef.scrollTo({ y: targetY, animated: true });
            scrolledToLoteRef.current = true;
          },
          () => {}
        );
      },
      () => {}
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

  const isTabLoading =
    tabActivo === 'ORVIT' ? loadingTabOrvit : loadingTabQf;

  return (
    <ScrollView ref={scrollViewRef} style={styles.container}>
      <Text style={styles.title}>
        {modoEditarReal
          ? '✏️ Editar Producto'
          : fromScanner
          ? '📷 Nuevo Producto Escaneado'
          : isNew
          ? '📝 Nuevo Producto'
          : '✏️ Editar Producto'}
      </Text>

      <View style={styles.badgeContainer}>
        <Text style={styles.badgeText}>📷 Código: {product.codigobarra}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>🆔 ID Producto</Text>
        <TextInput
          style={[styles.input, styles.disabledInput]}
          value={product.idProducto}
          editable={false}
        />

        <Text style={styles.label}>📝 Sucursal Origen</Text>
        <TextInput
          style={[styles.input, styles.disabledInput]}
          value={product.nombresucursal}
          editable={false}
        />

        <Text style={styles.label}>🚚 Sucursal Destino</Text>
        <TextInput
          style={[styles.input, styles.disabledInput]}
          value={product.sucursal_destino}
          editable={false}
        />

        <Text style={styles.label}>📝 Descripción *</Text>
        <TextInput
          style={[styles.input, styles.textArea]}
          value={product.descripcion}
          onChangeText={(text) => setProduct({ ...product, descripcion: text })}
          multiline
          numberOfLines={3}
        />

        <Text style={styles.label}>
          🔢 Número de Lote (del producto escaneado)
        </Text>
        <TextInput
          style={[styles.input, styles.disabledInput]}
          value={product.numLote}
          editable={false}
        />

        <Text style={styles.sectionTitle}>
          📅 Información adicional (opcional)
        </Text>

        <Text style={styles.label}>🏭 Fecha de Fabricación</Text>
        <TextInput
          style={styles.input}
          value={product.fechaFabricacion}
          onChangeText={(text) =>
            setProduct({ ...product, fechaFabricacion: text })
          }
          placeholder="YYYY-MM-DD"
        />

        <Text style={styles.label}>⏰ Fecha de Validez</Text>
        <TextInput
          style={styles.input}
          value={product.fechaValidez}
          onChangeText={(text) =>
            setProduct({ ...product, fechaValidez: text })
          }
          placeholder="YYYY-MM-DD"
        />

        <Text style={styles.label}>📅 Fecha de Recepción</Text>
        <TextInput
          style={styles.input}
          value={product.fechaRecepcion}
          onChangeText={(text) =>
            setProduct({ ...product, fechaRecepcion: text })
          }
          placeholder="YYYY-MM-DD"
        />
      </View>

      <View ref={tableCardRef} style={styles.tableCard}>
        <Text style={styles.tableTitle}>📦 Lotes del Producto</Text>

        {(fromScanner || modoEditarReal) && (
          <View
            style={{
              flexDirection: 'row',
              backgroundColor: '#e0e0e0',
              borderRadius: 8,
              overflow: 'hidden',
              marginBottom: 12,
            }}
          >
            <TouchableOpacity
              style={{
                flex: 1,
                paddingVertical: 10,
                alignItems: 'center',
                backgroundColor:
                  tabActivo === 'ORVIT' ? '#3498db' : 'transparent',
              }}
              onPress={() => handleTabChange('ORVIT')}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: 'bold',
                  color: tabActivo === 'ORVIT' ? '#fff' : '#7f8c8d',
                }}
              >
                🏬 ORVIT ({lotesOrvit.length})
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{
                flex: 1,
                paddingVertical: 10,
                alignItems: 'center',
                backgroundColor:
                  tabActivo === 'QF_ALMACEN' ? '#3498db' : 'transparent',
              }}
              onPress={() => handleTabChange('QF_ALMACEN')}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: 'bold',
                  color: tabActivo === 'QF_ALMACEN' ? '#fff' : '#7f8c8d',
                }}
              >
                🏬 QF ALMACEN ({lotesQfAlmacen.length})
              </Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.filterContainer}>
          <TouchableOpacity
            style={[
              styles.filterTab,
              filtroCantidad === 'CON_CANTIDAD' && styles.filterTabActive,
            ]}
            onPress={() => setFiltroCantidad('CON_CANTIDAD')}
          >
            <Text
              style={[
                styles.filterTabText,
                filtroCantidad === 'CON_CANTIDAD' &&
                  styles.filterTabTextActive,
              ]}
            >
              Con cantidad
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.filterTab,
              filtroCantidad === 'SIN_CANTIDAD' && styles.filterTabActive,
            ]}
            onPress={() => setFiltroCantidad('SIN_CANTIDAD')}
          >
            <Text
              style={[
                styles.filterTabText,
                filtroCantidad === 'SIN_CANTIDAD' &&
                  styles.filterTabTextActive,
              ]}
            >
              Sin Cantidad
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.filterTab,
              filtroCantidad === 'TODOS' && styles.filterTabActive,
            ]}
            onPress={() => setFiltroCantidad('TODOS')}
          >
            <Text
              style={[
                styles.filterTabText,
                filtroCantidad === 'TODOS' && styles.filterTabTextActive,
              ]}
            >
              Todos
            </Text>
          </TouchableOpacity>
        </View>

        {/* Header: Lote | Cant. | Ubicación | Cant. Agrup. | Ubic. Agrup. */}
        <View style={styles.tableHeader}>
          <Text style={[styles.headerCell, styles.colLote]}>Lote</Text>
          <Text style={[styles.headerCell, styles.colCantidad]}>Cant.</Text>
          <Text style={[styles.headerCell, styles.colUbicacion]}>Ubicación</Text>
          <Text style={[styles.headerCell, styles.colNoEdit]}>Cant. Agrup.</Text>
          <Text style={[styles.headerCell, styles.colNoEdit]}>Ubic. Agrup.</Text>
        </View>

        {loadingLotes || isTabLoading ? (
          <View style={styles.emptyTable}>
            <ActivityIndicator size="small" color="#3498db" />
            <Text style={[styles.emptyTableText, { marginTop: 8 }]}>
              Cargando lotes...
            </Text>
          </View>
        ) : lotesFiltrados.length === 0 ? (
          <View style={styles.emptyTable}>
            <Text style={styles.emptyTableText}>
              {lotesAMostrar.length === 0
                ? 'No se encontraron lotes para este producto en el almacén seleccionado'
                : filtroCantidad === 'CON_CANTIDAD'
                ? 'No hay lotes con cantidad > 0'
                : filtroCantidad === 'SIN_CANTIDAD'
                ? 'No hay lotes con cantidad en 0'
                : 'Sin lotes para mostrar'}
            </Text>

            {lotesAMostrar.length === 0 && (
              <TouchableOpacity
                style={styles.volverButton}
                onPress={() =>
                  navigation.navigate('Inventory', {
                    user,
                    inventarioActivo: invActivoParaVolver,
                  })
                }
              >
                <Text style={styles.volverButtonText}>
                  ← Volver al inventario
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          lotesFiltrados.map((lote, index) => {
            const esElLoteEscaneado = esLoteEscaneado(lote);
            const rowKey = lote.key || lote.groupKey;

            const cantAgrupada =
              lote.totalRegistrado !== undefined && lote.totalRegistrado > 0
                ? lote.totalRegistrado
                : 0;

            // 🆕 Ubic. Agrup. = SIEMPRE la agrupada (todas las ubicaciones),
            // sin fallback al input del usuario.
            const ubicAgrupada = lote.ubicacionAgrupada || '-';

            return (
              <View
                key={rowKey}
                ref={(ref) => {
                  loteRowRefs.current[rowKey] = ref;
                }}
                style={[
                  styles.tableRow,
                  index % 2 === 1 && styles.tableRowAlt,
                  esElLoteEscaneado && styles.tableRowHighlight,
                ]}
              >
                <View style={styles.colLote}>
                  <Text
                    style={[
                      styles.loteText,
                      esElLoteEscaneado && { color: '#155724' },
                    ]}
                  >
                    {lote.numeroLote}
                  </Text>
                  {formatFechaValidez(lote.fechaValidez) ? (
                    <Text style={styles.vencimientoText}>
                      📅 {formatFechaValidez(lote.fechaValidez)}
                    </Text>
                  ) : null}
                </View>

                <View style={styles.colCantidad}>
                  <TextInput
                    style={[
                      styles.ajustarInput,
                      esElLoteEscaneado && styles.ajustarInputHighlight,
                    ]}
                    value={lote.cantInput}
                    onChangeText={(text) =>
                      handleCantidadChange(text, lote.key || lote.groupKey)
                    }
                    placeholder="0"
                    placeholderTextColor="#bbb"
                    keyboardType="numeric"
                  />
                </View>

                <View style={styles.colUbicacion}>
                  <TextInput
                    style={styles.ubicacionInputLote}
                    value={lote.ubicacionInput}
                    onChangeText={(text) =>
                      handleUbicacionChange(text, lote.key || lote.groupKey)
                    }
                    placeholder="-"
                    placeholderTextColor="#bbb"
                  />
                </View>

                <View style={styles.colNoEdit}>
                  <Text style={[styles.noEditText, styles.totalText]}>
                    {cantAgrupada}
                  </Text>
                </View>

                <View style={styles.colNoEdit}>
                  <Text style={styles.noEditText}>
                    {ubicAgrupada}
                  </Text>
                </View>
              </View>
            );
          })
        )}

        {!loadingLotes && lotesAMostrar.length > 0 && (
          <View style={styles.resumenContainer}>
            <Text style={styles.resumenText}>
              Total: {lotesAMostrar.length} lote(s) · Mostrando:{' '}
              {lotesFiltrados.length}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.buttonRow}>
        <TouchableOpacity
          style={[styles.button, styles.cancelButton]}
          onPress={handleCancel}
        >
          <Text style={styles.buttonText}>Cancelar</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.button, styles.saveButton]}
          onPress={handleSave}
          disabled={saving}
        >
          <Text style={styles.buttonText}>
            {saving ? 'Guardando...' : '💾 Guardar'}
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.bottomSpace} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5', padding: 15 },
  centerContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingText: { marginTop: 10, color: '#7f8c8d' },
  title: {
    fontSize: 22,
    fontWeight: 'bold',
    marginBottom: 15,
    color: '#2c3e50',
    textAlign: 'center',
  },
  badgeContainer: {
    backgroundColor: '#34495e',
    padding: 10,
    borderRadius: 8,
    marginBottom: 15,
    alignItems: 'center',
  },
  badgeText: { color: '#fff', fontSize: 14, fontWeight: 'bold' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 15,
    marginBottom: 20,
    elevation: 2,
  },
  label: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#2c3e50',
    marginTop: 10,
    marginBottom: 5,
  },
  requiredLabel: { color: '#e74c3c' },
  sectionTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#2c3e50',
    marginTop: 20,
    marginBottom: 10,
    paddingBottom: 5,
    borderBottomWidth: 1,
    borderBottomColor: '#ddd',
  },
  input: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
    backgroundColor: '#fff',
  },
  disabledInput: { backgroundColor: '#f5f5f5', color: '#999' },
  textArea: { height: 80, textAlignVertical: 'top' },
  tableCard: {
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 12,
    marginBottom: 20,
    elevation: 2,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  tableTitle: {
    fontSize: 15,
    fontWeight: 'bold',
    color: '#2c3e50',
    marginBottom: 10,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
  },
  filterContainer: {
    flexDirection: 'row',
    backgroundColor: '#f1f5f9',
    borderRadius: 8,
    padding: 3,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  filterTab: {
    flex: 1,
    paddingVertical: 7,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
  },
  filterTabActive: { backgroundColor: '#3498db', elevation: 1 },
  filterTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748b',
    textAlign: 'center',
  },
  filterTabTextActive: { color: '#fff', fontWeight: 'bold' },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: '#2c3e50',
    borderRadius: 6,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  headerCell: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 11,
    textAlign: 'center',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  tableRowAlt: { backgroundColor: '#f8fafc' },
  tableRowHighlight: {
    backgroundColor: '#d4edda',
    borderLeftWidth: 4,
    borderLeftColor: '#28a745',
  },
  colLote: { flex: 1.3, paddingRight: 6, justifyContent: 'center' },
  colCantidad: {
    flex: 0.9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colNoEdit: {
    flex: 0.9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noEditText: {
    fontSize: 11,
    fontWeight: 'bold',
    color: '#2c3e50',
    textAlign: 'center',
    backgroundColor: '#ecf0f1',
    paddingVertical: 5,
    paddingHorizontal: 4,
    borderRadius: 6,
    width: '100%',
  },
  totalText: {
    color: '#27ae60',
    backgroundColor: '#e8f5e9',
  },
  colUbicacion: {
    flex: 1.2,
    paddingLeft: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loteText: {
    fontSize: 11,
    fontWeight: 'bold',
    color: '#334155',
    flexWrap: 'wrap',
  },
  vencimientoText: {
    fontSize: 9,
    color: '#64748b',
    marginTop: 2,
    fontWeight: '500',
  },
  ajustarInput: {
    borderWidth: 1.5,
    borderColor: '#27ae60',
    borderRadius: 6,
    paddingVertical: 5,
    paddingHorizontal: 4,
    fontSize: 13,
    fontWeight: 'bold',
    textAlign: 'center',
    backgroundColor: '#fff',
    width: '100%',
    color: '#27ae60',
  },
  ajustarInputHighlight: {
    borderColor: '#155724',
    backgroundColor: '#e8f5e9',
  },
  ubicacionInputLote: {
    borderWidth: 1.5,
    borderColor: '#3498db',
    borderRadius: 6,
    paddingVertical: 5,
    paddingHorizontal: 4,
    fontSize: 12,
    textAlign: 'center',
    backgroundColor: '#fff',
    width: '100%',
    color: '#2c3e50',
  },
  emptyTable: { padding: 20, alignItems: 'center' },
  emptyTableText: {
    color: '#94a3b8',
    fontSize: 13,
    fontStyle: 'italic',
    textAlign: 'center',
  },
  volverButton: {
    marginTop: 15,
    paddingVertical: 10,
    paddingHorizontal: 20,
    backgroundColor: '#95a5a6',
    borderRadius: 8,
  },
  volverButtonText: { color: '#fff', fontWeight: 'bold', fontSize: 14 },
  resumenContainer: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#eee',
    alignItems: 'center',
  },
  resumenText: { fontSize: 11, color: '#64748b', fontWeight: '600' },
  buttonRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 30,
  },
  button: { flex: 1, padding: 15, borderRadius: 10, alignItems: 'center' },
  saveButton: { backgroundColor: '#27ae60' },
  cancelButton: { backgroundColor: '#95a5a6' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  bottomSpace: { height: 30 },
});