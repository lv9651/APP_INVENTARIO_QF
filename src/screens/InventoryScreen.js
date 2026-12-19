import React, { useState, useEffect } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, Alert, Modal, BackHandler, ActivityIndicator, TextInput } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as XLSX from 'xlsx';
import ScannerScreen from './ScannerScreen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  getTomaInventario,
  iniciarInventario,
  finalizarInventario,
  eliminarTomaInventario,
  listarAlmacenes,
  getProductosReconteo,
  getInventarioEstado,
} from '../services/api';
import { useFocusEffect } from '@react-navigation/native';

const ID_SUCURSAL_CENTRAL = '18';
const ID_ALMACEN_LAB_CENTRAL = '100';
const ID_ALMACEN_PRODUCTO_TERMINADO = '131';
const ID_ALMACEN_MATERIA_PRIMA = '101';
const ID_ALMACEN_ENVASES = '102';
const ID_ALMACEN_ECONOMATO = '168';

const SUCURSALES_EXCLUIDAS_REAPERTURA = ['66'];
const SUCURSAL_ORVIT = '67';
const SUCURSAL_QF_ALMACEN = '22';
const SUCURSAL_QF_CENTRAL = '18'; // ⚠️ AJUSTA este ID si QF Central no es 18

const esAlmacenPT = (idAlm) => String(idAlm) === String(ID_ALMACEN_PRODUCTO_TERMINADO);

const esAlmacenMPoEnvase = (idAlm) =>
  String(idAlm) === ID_ALMACEN_MATERIA_PRIMA ||
  String(idAlm) === ID_ALMACEN_ENVASES ||
  String(idAlm) === ID_ALMACEN_ECONOMATO;

const esSucursalOrvitOrQfAlmacen = (idSuc) =>
  String(idSuc) === SUCURSAL_ORVIT ||
  String(idSuc) === SUCURSAL_QF_ALMACEN ||
  String(idSuc) === SUCURSAL_QF_CENTRAL;

const debePasarAConteo = ({ idAlmacen, idSucursal, conteoActual, diferencia, valorizadoTotal }) => {
  if (SUCURSALES_EXCLUIDAS_REAPERTURA.includes(String(idSucursal))) return false;

  const dif = Math.abs(Number(diferencia) || 0);
  const valorizado = Math.abs(Number(valorizadoTotal) || 0);
  const esSucursalEspecial = esSucursalOrvitOrQfAlmacen(idSucursal);

  // 1) PT: siempre dif >= 1 (igual para todas las sucursales)
  if (esAlmacenPT(idAlmacen)) {
    return dif >= 1;
  }

  // 2) MP / Envase / Económato: SIEMPRE por valorizado
  if (esAlmacenMPoEnvase(idAlmacen)) {
    if (esSucursalEspecial) {
      // ORVIT / QF Almacén / QF Central → valorizado 50 / 300
      if (conteoActual === 1) return valorizado >= 50;
      if (conteoActual === 2) return valorizado >= 300;
      return false;
    }
    // Resto de sucursales → valorizado 10 / 100
    if (conteoActual === 1) return valorizado >= 10;
    if (conteoActual === 2) return valorizado >= 100;
    return false;
  }

  // 3) Sucursales especiales (ORVIT / QF Almacén / QF Central) para almacenes que no son PT ni MP/Envase/Económato
  if (esSucursalEspecial) {
    return dif >= 1;
  }

  // 4) Resto: genérico
  if (conteoActual === 1) return dif >= 1;
  if (conteoActual === 2) return dif >= 1;
  return false;
};

function LoadingOverlay({ visible, texto, segundos, progreso }) {
  if (!visible) return null;
  const mm = String(Math.floor(segundos / 60)).padStart(2, '0');
  const ss = String(segundos % 60).padStart(2, '0');
  const porcentaje =
    progreso && progreso.total > 0
      ? Math.min(100, Math.round((progreso.actual / progreso.total) * 100))
      : null;

  return (
    <View style={styles.loadingOverlay}>
      <View style={styles.loadingCard}>
        <ActivityIndicator size="large" color="#3498db" />
        <Text style={styles.loadingTitle}>{texto || 'Procesando...'}</Text>
        <Text style={styles.loadingTimer}>⏱️ {mm}:{ss}</Text>
        {porcentaje !== null && (
          <>
            <View style={styles.progressBarBg}>
              <View style={[styles.progressBarFill, { width: `${porcentaje}%` }]} />
            </View>
            <Text style={styles.loadingProgress}>
              {progreso.actual} / {progreso.total} ({porcentaje}%)
            </Text>
          </>
        )}
      </View>
    </View>
  );
}

function getAlmacenesDelInventario(inventarioActivo) {
  return String(inventarioActivo?.idtipoalmacen || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export default function InventoryScreen({ navigation, route }) {
  const [items, setItems] = useState([]);
  const [showScanner, setShowScanner] = useState(false);
  const [sessionId] = useState(`INV-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`);
  const [isLoading, setIsLoading] = useState(true);

  const [tipoInventario, setTipoInventario] = useState('PARCIAL');
  const [inventarioEstado, setInventarioEstado] = useState('PENDIENTE');
  const [fechaInicioInventario, setFechaInicioInventario] = useState(null);
  const [fechaFinInventario, setFechaFinInventario] = useState(null);
  const [loadingAccion, setLoadingAccion] = useState(false);

  const [conteoActual, setConteoActual] = useState(1);
  const [productosReconteo, setProductosReconteo] = useState([]);

  const [almacenes, setAlmacenes] = useState([]);
  const [almacenesSeleccionados, setAlmacenesSeleccionados] = useState([]);
  const [cargandoAlmacenes, setCargandoAlmacenes] = useState(false);
  const [modalAlmacenVisible, setModalAlmacenVisible] = useState(false);

  const [productosExpandidos, setProductosExpandidos] = useState({});
  const [adminPanelExpanded, setAdminPanelExpanded] = useState(true);

  const [procesando, setProcesando] = useState(false);
  const [procesandoTexto, setProcesandoTexto] = useState('');
  const [procesandoSegundos, setProcesandoSegundos] = useState(0);
  const [procesandoProgreso, setProcesandoProgreso] = useState(null);

  const [filtroProducto, setFiltroProducto] = useState('');

  const user = route.params?.user;
  const inventarioActivoRaw = route.params?.inventarioActivo;
  const inventarioActivo = Array.isArray(inventarioActivoRaw)
    ? inventarioActivoRaw[0]
    : inventarioActivoRaw;

  const idSucursalInventario =
    inventarioActivo?.idsucursal_inventario ??
    user?.idsucursal ??
    user?.sucursalId ??
    '';

  const crearNuevo = route.params?.crearNuevo || false;
  const isAdmin = user?.role === 'ADMINISTRADOR';
  const insets = useSafeAreaInsets();

  const [viewMode, setViewMode] = useState(isAdmin ? 'todos' : 'mis');

  const esSucursalCentral = String(idSucursalInventario) === ID_SUCURSAL_CENTRAL;
  const almacenesDelInventario = getAlmacenesDelInventario(inventarioActivo);

  const estaHabilitado = (alm) => {
    if (!alm) return false;
    const valor = alm.Habilitado ?? alm.habilitado;
    return valor === 1 || valor === true || valor === '1' || valor === 'true';
  };

  const almacenSeleccionado = almacenesSeleccionados[0] || null;

  useEffect(() => {
    const cargarConteoDesdeBackend = async () => {
      try {
        const estadoRes = await getInventarioEstado();
        const lista = Array.isArray(estadoRes?.data)
          ? estadoRes.data
          : Array.isArray(estadoRes)
          ? estadoRes
          : [estadoRes];

        const idapertura =
          inventarioActivo?.idaperturainventario ||
          inventarioActivo?.id ||
          route.params?.inventarioActivo?.idaperturainventario ||
          null;

        const inv = idapertura
          ? lista.find((i) => String(i.idaperturainventario) === String(idapertura))
          : lista.find((i) => String(i.estado || '').toUpperCase() === 'INICIADO');

        if (inv && inv.conteo_actual != null) {
          setConteoActual(Number(inv.conteo_actual));
        }
      } catch (e) {
        console.error('Error leyendo conteo del backend:', e);
      }
    };
    cargarConteoDesdeBackend();
  }, []);

  useEffect(() => {
    const nuevoConteo = Number(
      route.params?.inventarioActivo?.conteo_actual ??
      inventarioActivo?.conteo_actual ??
      1
    );
    setConteoActual(nuevoConteo);
  }, [route.params?.inventarioActivo, inventarioActivo]);

  useEffect(() => {
    let interval = null;
    if (procesando) {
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
  }, [procesando]);

  const cargarEstadoInventario = () => {
    if (inventarioActivo) {
      setInventarioEstado(inventarioActivo.estado || 'INICIADO');
      setTipoInventario(inventarioActivo.tipo || 'PARCIAL');
      if (inventarioActivo.fecha_inicio) setFechaInicioInventario(inventarioActivo.fecha_inicio);
      if (inventarioActivo.fecha_fin) setFechaFinInventario(inventarioActivo.fecha_fin);
      if (inventarioActivo.conteo_actual) setConteoActual(Number(inventarioActivo.conteo_actual));
    } else if (crearNuevo) {
      setInventarioEstado('PENDIENTE');
      setTipoInventario('PARCIAL');
    }
  };

  useEffect(() => {
    cargarEstadoInventario();
  }, []);

  useEffect(() => {
    const cargarAlmacenes = async () => {
      if (!isAdmin) return;
      setCargandoAlmacenes(true);
      try {
        const data = await listarAlmacenes();
        const lista = data || [];

        // ✅ Todas las sucursales (incluida Central 18) pueden elegir cualquier almacén
        const listaSinLabCentral = lista.filter((a) => String(a.idAlmacen) !== ID_ALMACEN_LAB_CENTRAL);
        setAlmacenes(listaSinLabCentral);
        const primerHabilitado = listaSinLabCentral.find((a) => estaHabilitado(a));
        if (primerHabilitado) setAlmacenesSeleccionados([primerHabilitado]);
        else if (listaSinLabCentral.length > 0) setAlmacenesSeleccionados([listaSinLabCentral[0]]);
        else setAlmacenesSeleccionados([]);
      } catch (e) {
        console.error('Error cargando almacenes:', e);
      } finally {
        setCargandoAlmacenes(false);
      }
    };
    cargarAlmacenes();
  }, [isAdmin, idSucursalInventario]);

  useFocusEffect(
    React.useCallback(() => {
      if (user) loadProducts();
    }, [viewMode, user, conteoActual])
  );

  useEffect(() => {
    const cargar = async () => {
      if (conteoActual <= 1) {
        setProductosReconteo([]);
        return;
      }
      const id = inventarioActivo?.idaperturainventario || inventarioActivo?.id;
      if (!id) return;
      try {
        const lista = await getProductosReconteo(id, conteoActual, user?.id, isAdmin);
        setProductosReconteo(lista);
      } catch (e) {
        setProductosReconteo([]);
      }
    };
    cargar();
  }, [conteoActual, inventarioActivo, user, isAdmin]);

  const filtrarPorAlmacen = (productos) => {
    if (!productos || productos.length === 0) return productos || [];
    if (almacenesDelInventario.length === 0) return productos;

    return productos.filter((prod) => {
      const idAlm = String(
        prod.idtipoalmacen ?? prod.idTipoAlmacen ?? prod.idalmacen ?? ''
      ).trim();
      if (!idAlm) return true;
      return almacenesDelInventario.includes(idAlm);
    });
  };

  const loadProducts = async () => {
    setIsLoading(true);
    try {
      let productos;
      const esAdmin = user?.role === 'ADMINISTRADOR';
      const idaperturainventario =
        inventarioActivo?.idaperturainventario || inventarioActivo?.id || null;

      if (viewMode === 'mis') {
        productos = await getTomaInventario(user?.id);
      } else if (esAdmin) {
        const todos = await getTomaInventario();
        if (idaperturainventario) {
          const filtrados = todos.filter(
            (prod) => String(prod.idaperturainventario) === String(idaperturainventario)
          );
          productos = filtrados.length === 0 ? todos : filtrados;
        } else {
          productos = todos;
        }
      }

      if (!productos || productos.length === 0) {
        setItems([]);
        return;
      }

      productos = filtrarPorAlmacen(productos);

      let conteoParaFiltrar = conteoActual;
      if (conteoParaFiltrar === 1) {
        try {
          const estadoRes = await getInventarioEstado();
          const lista = Array.isArray(estadoRes?.data)
            ? estadoRes.data
            : Array.isArray(estadoRes)
            ? estadoRes
            : [estadoRes];

          const idapertura =
            inventarioActivo?.idaperturainventario ||
            inventarioActivo?.id ||
            null;

          const inv = idapertura
            ? lista.find((i) => String(i.idaperturainventario) === String(idapertura))
            : lista.find((i) => String(i.estado || '').toUpperCase() === 'INICIADO');

          if (inv && Number(inv.conteo_actual) > 1) {
            conteoParaFiltrar = Number(inv.conteo_actual);
            setConteoActual(conteoParaFiltrar);
          }
        } catch (e) {}
      }

      const gruposMap = new Map();

      productos.forEach((prod) => {
        const codigo = prod.codigoBarra || prod.codigobarra || '';
        if (!codigo) return;

        const cantNueva = parseFloat(prod.cant_Nueva) || 0;
        const numLote = prod.numLote || 'N/A';
        const ubicacion = prod.ubicacion || '-';
        const conteoFila = Number(prod.conteo || 1);

        const precio = parseFloat(prod.precio ?? prod.Precio ?? prod.precioc ?? 0) || 0;
        const valorizadoLote = cantNueva * precio;

        const idAlmacenFila = String(
          prod.idtipoalmacen ?? prod.idTipoAlmacen ?? prod.idalmacen ?? ''
        ).trim();

        const idSucursalFila = String(
          prod.idsucursal_destino ??
          prod.idsucursal ??
          prod.id_sucursal_origen ??
          prod.idsucursal_logueado ??
          user?.sucursalId ??
          ''
        ).trim();

        if (!gruposMap.has(codigo)) {
          gruposMap.set(codigo, {
            idTomaInventario: prod.idTomaInventario,
            codigobarra: codigo,
            name: prod.descripcion || '',
            usuario: prod.empleadoRegistro || prod.usuarioRegistro || 'Usuario',
            fecha_edicion: prod.fechaActualizacion
              ? new Date(prod.fechaActualizacion).toLocaleString()
              : new Date().toLocaleString(),
            nombresucursal: prod.nombresucursal,
            sucursal_destino: prod.sucursal_destino || 'N/A',
            idproducto: prod.idProducto || 0,
            idaperturainventario: prod.idaperturainventario,
            cantidad_nueva: 0,
            cantidad_nuevaConteoActual: 0,
            diferencialPorConteo: { 1: 0, 2: 0, 3: 0 },
            valorizadoPorConteo: { 1: 0, 2: 0, 3: 0 },
            cantExistencial: 0,
            lotes: [],
            ubicaciones: [],
            conteos: { 1: 0, 2: 0, 3: 0 },
            todosLosIds: [],
            valorizadoTotal: 0,
            idtipoalmacen: idAlmacenFila,
            idsucursal: idSucursalFila,
            diferencial: 0,
          });
        }

        const grupo = gruposMap.get(codigo);
        grupo.cantidad_nueva += cantNueva;
        grupo.conteos[conteoFila] = (grupo.conteos[conteoFila] || 0) + cantNueva;
        grupo.valorizadoTotal += valorizadoLote;
        grupo.valorizadoPorConteo[conteoFila] =
          (grupo.valorizadoPorConteo[conteoFila] || 0) + valorizadoLote;

        if (cantNueva > 0) {
          grupo.cantExistencial += parseFloat(prod.cantExistencial) || 0;

          if (conteoFila === conteoParaFiltrar) {
            grupo.cantidad_nuevaConteoActual =
              (grupo.cantidad_nuevaConteoActual || 0) + cantNueva;
          }

          const cantExistFila = parseFloat(prod.cantExistencial) || 0;
          grupo.diferencialPorConteo[conteoFila] =
            (grupo.diferencialPorConteo[conteoFila] || 0) +
            (cantNueva - cantExistFila);
        }

        if (!grupo.idtipoalmacen && idAlmacenFila) grupo.idtipoalmacen = idAlmacenFila;
        if (!grupo.idsucursal && idSucursalFila) grupo.idsucursal = idSucursalFila;

        if (prod.idTomaInventario != null) {
          grupo.todosLosIds.push(prod.idTomaInventario);
        }

        const loteKey = `${numLote}__${conteoFila}`;
        const loteExistente = grupo.lotes.find((l) => l.key === loteKey);
        if (!loteExistente) {
          grupo.lotes.push({
            key: loteKey,
            idsTomaInventario: prod.idTomaInventario != null ? [prod.idTomaInventario] : [],
            numLote: numLote,
            cant_Nueva: cantNueva,
            ubicacion: ubicacion,
            conteo: conteoFila,
            precio: precio,
            valorizado: valorizadoLote,
          });
        } else {
          loteExistente.cant_Nueva += cantNueva;
          loteExistente.valorizado = (loteExistente.valorizado || 0) + valorizadoLote;
          if (
            prod.idTomaInventario != null &&
            !loteExistente.idsTomaInventario.includes(prod.idTomaInventario)
          ) {
            loteExistente.idsTomaInventario.push(prod.idTomaInventario);
          }
        }

        if (ubicacion && ubicacion !== '-' && !grupo.ubicaciones.includes(ubicacion)) {
          grupo.ubicaciones.push(ubicacion);
        }
      });

      const itemsList = Array.from(gruposMap.values()).map((grupo) => {
        const cantExist = parseFloat(grupo.cantExistencial) || 0;
        const c1 = grupo.conteos?.[1] || 0;
        const c2 = grupo.conteos?.[2] || 0;
        const c3 = grupo.conteos?.[3] || 0;
        const totalContado = c3 > 0 ? c3 : c2 > 0 ? c2 : c1 > 0 ? c1 : 0;

        const diferencial = grupo.diferencialPorConteo?.[conteoParaFiltrar] || 0;
        const conteoAnterior = conteoParaFiltrar - 1;
        const diferencialAnterior =
          grupo.diferencialPorConteo?.[conteoAnterior] || 0;
        const valorizadoDiferenciaAnterior =
          grupo.valorizadoPorConteo?.[conteoAnterior] || 0;

        return {
          ...grupo,
          cantExistencial: cantExist,
          totalContado,
          diferencial,
          diferencialAnterior,
          valorizadoDiferenciaAnterior,
          cantidad_nueva:
            grupo.cantidad_nuevaConteoActual ?? grupo.cantidad_nueva ?? 0,
          ubicacion:
            grupo.ubicaciones.length > 0 ? grupo.ubicaciones.join(', ') : '-',
          lote:
            grupo.lotes.length === 1
              ? grupo.lotes[0].numLote
              : `${grupo.lotes.length} lotes`,
        };
      });

   const itemsFiltrados = conteoParaFiltrar >= 2
  ? itemsList.filter((grupo) => {
      // ✅ SOLO PARA PT: si el producto tiene registro en el conteo actual
      // (aunque la cantidad sea 0), mostrarlo siempre
      if (esAlmacenPT(grupo.idtipoalmacen)) {
        const tieneRegistroEnConteoActual = (grupo.lotes || []).some(
          (lote) => Number(lote.conteo) === Number(conteoParaFiltrar)
        );
        if (tieneRegistroEnConteoActual) return true;
      }

      // Para PT sin registro en conteo actual y para los demás almacenes: lógica normal
      return debePasarAConteo({
        idAlmacen: grupo.idtipoalmacen,
        idSucursal: grupo.idsucursal,
        conteoActual: conteoParaFiltrar - 1,
        diferencia: grupo.diferencialAnterior,
        valorizadoTotal: grupo.valorizadoTotal,
      });
    })
  : itemsList;


      console.log('🔎 DIAGNOSTICO FILTRO →', {
        conteoActual,
        conteoParaFiltrar,
        inventarioActivoConteo: inventarioActivo?.conteo_actual,
        totalItems: itemsList.length,
        filtrados: itemsFiltrados.length,
        primerItem: itemsList[0] ? {
          codigo: itemsList[0].codigobarra,
          idtipoalmacen: itemsList[0].idtipoalmacen,
          idsucursal: itemsList[0].idsucursal,
          diferencial: itemsList[0].diferencial,
          diferencialAnterior: itemsList[0].diferencialAnterior,
          valorizadoTotal: itemsList[0].valorizadoTotal,
          valorizadoDiferenciaAnterior: itemsList[0].valorizadoDiferenciaAnterior,
          cantidad_nueva: itemsList[0].cantidad_nueva,
        } : null,
      });

      setItems(itemsFiltrados);
    } catch (error) {
      console.error('Error cargando productos:', error);
      setItems([]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (route.params?.productoActualizado && route.params?.actualizarLista) {
      loadProducts();
      navigation.setParams({ productoActualizado: null, actualizarLista: false });
    }
  }, [route.params]);

  const itemsFiltrados = (() => {
    const q = String(filtroProducto || '').trim().toUpperCase();
    if (!q) return items;
    return items.filter((it) => {
      const cod = String(it.codigobarra || '').toUpperCase();
      const name = String(it.name || '').toUpperCase();
      return cod.includes(q) || name.includes(q);
    });
  })();

  const toggleExpandir = (codigo) => {
    setProductosExpandidos((prev) => ({ ...prev, [codigo]: !prev[codigo] }));
  };

  const handleCambiarTipo = (tipo) => {
    if (inventarioEstado === 'INICIADO') {
      Alert.alert('Inventario en curso', 'No se puede cambiar el tipo porque el inventario ya fue iniciado.');
      return;
    }
    setTipoInventario(tipo);
  };

  const handleSalir = () => {
    navigation.replace('SelectInventory', { user });
  };

  const toggleAlmacenSeleccionado = (alm) => {
    if (!alm) return;
    const id = String(alm.idAlmacen);
    const esPT = id === String(ID_ALMACEN_PRODUCTO_TERMINADO);

    const yaSeleccionado = almacenesSeleccionados.some(
      (a) => String(a.idAlmacen) === id
    );

    if (esPT) {
      if (yaSeleccionado) {
        setAlmacenesSeleccionados([]);
      } else {
        setAlmacenesSeleccionados([alm]);
      }
      return;
    }

    const sinPT = almacenesSeleccionados.filter(
      (a) => String(a.idAlmacen) !== String(ID_ALMACEN_PRODUCTO_TERMINADO)
    );

    if (yaSeleccionado) {
      setAlmacenesSeleccionados(sinPT.filter((a) => String(a.idAlmacen) !== id));
    } else {
      setAlmacenesSeleccionados([...sinPT, alm]);
    }
  };

  useEffect(() => {
    const onBackPress = () => {
      if (conteoActual >= 2 && productosReconteo.length > 0) {
        handleSalir();
        return true;
      }
      return false;
    };

    const sub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => sub.remove();
  }, [conteoActual, productosReconteo, items]);

  const handleIniciarInventario = () => {
    if (!tipoInventario) return Alert.alert('Error', 'Seleccione un tipo de inventario');
    if (almacenesSeleccionados.length === 0) return Alert.alert('Error', 'Seleccione al menos un almacén');

    if (SUCURSALES_EXCLUIDAS_REAPERTURA.includes(String(idSucursalInventario))) {
      return Alert.alert(
        '⛔ No aplica',
        'Esta reapertura no aplica para QF Droguería.'
      );
    }

    for (const alm of almacenesSeleccionados) {
      if (!estaHabilitado(alm)) {
        return Alert.alert('🔒 Almacén bloqueado', `El almacén "${alm.descripcion}" está deshabilitado.`);
      }
    }

    const hayPT = almacenesSeleccionados.some(
      (a) => String(a.idAlmacen) === String(ID_ALMACEN_PRODUCTO_TERMINADO)
    );
    if (hayPT && almacenesSeleccionados.length > 1) {
      return Alert.alert('⛔ Combinación inválida', 'El almacén PT (Producto Terminado) no se puede combinar con otros almacenes.');
    }

    const nombresAlmacenes = almacenesSeleccionados.map((a) => a.descripcion).join(', ');
    const idsAlmacenesStr = almacenesSeleccionados.map((a) => String(a.idAlmacen)).join(',');

    Alert.alert(
      'Iniciar Inventario',
      `¿Está seguro de INICIAR el inventario ${
        tipoInventario === 'TOTAL' ? 'TOTAL' : 'PARCIAL'
      }?\n\n` +
        `🏢 Sucursal: ${user?.sucursalNombre || 'N/A'}\n` +
        `🏬 Almacén(es): ${nombresAlmacenes}\n\n` +
        `⚠️ Una vez iniciado, todos los usuarios podrán escanear productos.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Iniciar',
          onPress: async () => {
            setLoadingAccion(true);
            try {
              const idSucursal = String(idSucursalInventario || '').trim();

              const result = await iniciarInventario(
                tipoInventario,
                String(user?.id),
                idSucursal,
                idsAlmacenesStr
              );

              if (result.success) {
                setInventarioEstado('INICIADO');
                setFechaInicioInventario(new Date().toLocaleString());
                setConteoActual(Number(result.conteo_actual || 1));

                const nuevoInventario = {
                  idaperturainventario: result.id || null,
                  estado: 'INICIADO',
                  tipo: tipoInventario,
                  idtipoalmacen: idsAlmacenesStr,
                  idsucursal_inventario: idSucursal,
                  nombre_sucursal_inventario: user?.sucursalNombre || '',
                  fecha_inicio: new Date().toISOString(),
                  conteo_actual: Number(result.conteo_actual || 1),
                  nombre_almacen: nombresAlmacenes,
                };

                navigation.setParams({ inventarioActivo: nuevoInventario });
                Alert.alert('✅ Éxito', result.mensaje || `Inventario iniciado correctamente`);
                loadProducts();
              } else {
                Alert.alert('⚠️ No se pudo iniciar', result.message || result.mensaje || 'Ya existe un inventario en curso.');
              }
            } catch (error) {
              Alert.alert('Error', 'No se pudo iniciar el inventario');
            } finally {
              setLoadingAccion(false);
            }
          },
        },
      ]
    );
  };

  const handleFinalizarInventario = () => {
    const totalUnits = items.reduce((sum, i) => sum + (i.cantidad_nueva || 0), 0);
    const nombresAlmacenes = almacenesSeleccionados.map((a) => a.descripcion).join(', ') || 'N/A';
    Alert.alert(
      'Finalizar Inventario',
      `¿Está seguro de FINALIZAR el inventario?\n\n📋 Tipo: ${tipoInventario === 'TOTAL' ? 'INVENTARIO TOTAL' : 'INVENTARIO PARCIAL'}\n🏬 Almacén(es): ${nombresAlmacenes}\n📦 Productos registrados: ${items.length}\n📊 Unidades totales: ${totalUnits}\n\n⚠️ Después de finalizar, NO se podrán agregar más productos.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Finalizar', style: 'destructive', onPress: () => ejecutarFinalizar(true) },
      ]
    );
  };

  const ejecutarFinalizar = async (finalizar) => {
    const activos = Array.isArray(inventarioActivo)
      ? inventarioActivo
      : inventarioActivo
      ? [inventarioActivo]
      : [];

    if (activos.length === 0) {
      return Alert.alert('Error', 'No se pudo identificar el inventario');
    }

    setLoadingAccion(true);
    const errores = [];
    let ok = 0;

    try {
      for (const inv of activos) {
        const id = inv?.idaperturainventario || inv?.id;
        if (!id) continue;
        const conteo = Number(inv?.conteo_actual || conteoActual || 1);
        try {
          const result = await finalizarInventario(String(user?.id), id, conteo, finalizar);
          if (result?.success) {
            ok++;

            if (!finalizar) {
              const nuevoConteo = Number(result.conteo_actual || conteo + 1);
              setConteoActual(nuevoConteo);

              const invActualizado = {
                ...inv,
                conteo_actual: nuevoConteo,
                estado: 'INICIADO',
              };

              navigation.setParams({ inventarioActivo: { ...invActualizado } });

              setTimeout(() => loadProducts(), 300);
            }
          } else {
            errores.push(`Apertura ${id}: ${result?.mensaje || result?.message || 'Error'}`);
          }
        } catch (e) {
          errores.push(`Apertura ${id}: ${e.message}`);
        }
      }

      if (finalizar) {
        setInventarioEstado('FINALIZADO');
        setFechaFinInventario(new Date().toLocaleString());
        Alert.alert(
          ok > 0 ? '✅ Éxito' : '❌ Error',
          `${ok} inventario(s) finalizado(s).` +
            (errores.length > 0 ? `\n\nErrores:\n${errores.join('\n')}` : '')
        );
        navigation.replace('SelectInventory', { user });
      } else {
        Alert.alert(
          ok > 0 ? '✅ Éxito' : '❌ Error',
          `Conteo cerrado en ${ok} inventario(s).` +
            (errores.length > 0 ? `\n\nErrores:\n${errores.join('\n')}` : '')
        );
        loadProducts();
      }
    } catch (error) {
      Alert.alert('❌ Error', error?.message || 'Error al finalizar');
    } finally {
      setLoadingAccion(false);
    }
  };

  const addItem = (product) => {
    if (inventarioEstado !== 'INICIADO') {
      Alert.alert(
        '⛔ Inventario no activo',
        inventarioEstado === 'PENDIENTE'
          ? 'El inventario aún no ha sido iniciado por el administrador.'
          : 'El inventario ya fue finalizado. No se pueden agregar más productos.'
      );
      return;
    }

    const barcodeValue = product.codigoBarra || product.codigobarra;
    const existingIndex = items.findIndex((i) => i.codigobarra === barcodeValue);

    if (existingIndex !== -1) {
      const newItems = [...items];
      newItems[existingIndex] = {
        ...newItems[existingIndex],
        cantidad_nueva: product.cant_Nueva || 0,
        fecha_edicion: new Date().toLocaleString(),
      };
      setItems(newItems);
      Alert.alert('Éxito', `Cantidad actualizada a: ${product.cant_Nueva || 0}`);
    } else {
      const precioProd = parseFloat(product.precio ?? product.Precio ?? 0) || 0;
      const cantProd = parseFloat(product.cant_Nueva) || 0;
      const newItem = {
        idTomaInventario: product.idTomaInventario,
        codigobarra: barcodeValue,
        name: product.descripcion,
        lote: product.numLote || 'N/A',
        cantidad_nueva: cantProd,
        fecha_edicion: new Date().toLocaleString(),
        usuario: user?.empleado || user?.name || user?.username || 'Usuario',
        nombresucursal: product.nombresucursal || user?.sucursalNombre || 'N/A',
        sucursal_destino: product.sucursal_destino || user?.sucursalId || 'N/A',
        ubicacion: product.ubicacion || 'N/A',
        idproducto: product.idProducto || 0,
        lotes: [{
          idTomaInventario: product.idTomaInventario,
          numLote: product.numLote || 'N/A',
          cant_Nueva: cantProd,
          ubicacion: product.ubicacion || '-',
          conteo: conteoActual,
          precio: precioProd,
        }],
        ubicaciones: product.ubicacion ? [product.ubicacion] : [],
        valorizadoTotal: cantProd * precioProd,
        idtipoalmacen: String(product.idtipoalmacen ?? product.idTipoAlmacen ?? product.idalmacen ?? '').trim(),
        idsucursal: String(product.idsucursal_destino ?? product.idsucursal ?? user?.sucursalId ?? '').trim(),
      };
      setItems([...items, newItem]);
      Alert.alert('Éxito', 'Producto agregado');
    }
  };

  const deleteItem = async (item) => {
    const totalRegistros = (item.todosLosIds?.length) || (item.lotes?.length || 1);
    Alert.alert(
      'Eliminar producto',
      `¿Desea eliminar "${item.name}"?\n\nSe eliminarán ${totalRegistros} registro(s) de lote.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Eliminar',
          style: 'destructive',
          onPress: async () => {
            setProcesando(true);
            setProcesandoTexto('Eliminando registros...');
            setProcesandoProgreso({ actual: 0, total: 0 });

            try {
              let exitoTotal = true;
              let eliminados = 0;
              const errores = [];

              const idsA_Eliminar = new Set();

              if (Array.isArray(item.todosLosIds)) {
                item.todosLosIds.forEach((id) => {
                  if (id != null) idsA_Eliminar.add(id);
                });
              }

              if (Array.isArray(item.lotes)) {
                for (const lote of item.lotes) {
                  const idsLote =
                    lote.idsTomaInventario ||
                    (lote.idTomaInventario != null ? [lote.idTomaInventario] : []);
                  idsLote.forEach((id) => {
                    if (id != null) idsA_Eliminar.add(id);
                  });
                }
              }

              if (idsA_Eliminar.size === 0 && item.idTomaInventario != null) {
                idsA_Eliminar.add(item.idTomaInventario);
              }

              const total = idsA_Eliminar.size;
              setProcesandoProgreso({ actual: 0, total });

              for (const id of idsA_Eliminar) {
                try {
                  const result = await eliminarTomaInventario(id);
                  if (result?.success) {
                    eliminados++;
                  } else {
                    exitoTotal = false;
                    errores.push(`id ${id}: ${result?.message || 'Error'}`);
                  }
                } catch (e) {
                  exitoTotal = false;
                  errores.push(`id ${id}: ${e.message || 'Error de red'}`);
                }
                setProcesandoProgreso({ actual: eliminados, total });
              }

              setProcesandoTexto('Actualizando lista...');
              await loadProducts();

              if (exitoTotal) {
                Alert.alert('✅ Éxito', `${eliminados} registro(s) eliminado(s) correctamente`);
              } else {
                Alert.alert(
                  '⚠️ Advertencia',
                  `Eliminados: ${eliminados}/${total}\n\nErrores:\n` + errores.join('\n')
                );
              }
            } catch (error) {
              Alert.alert('❌ Error', 'Error al conectar con el servidor');
            } finally {
              setProcesando(false);
              setProcesandoProgreso(null);
              setProcesandoTexto('');
            }
          },
        },
      ]
    );
  };

  const exportToExcel = async () => {
    setProcesando(true);
    setProcesandoTexto('Generando Excel...');
    setProcesandoProgreso(null);
    try {
      const todosRaw = await getTomaInventario(null);
      const idaperturainventario =
        inventarioActivo?.idaperturainventario || inventarioActivo?.id || null;

      let todos = idaperturainventario
        ? (todosRaw || []).filter((r) => String(r.idaperturainventario) === String(idaperturainventario))
        : todosRaw || [];

      todos = filtrarPorAlmacen(todos);

      if (!todos || todos.length === 0) {
        Alert.alert('Error', 'No hay registros en la base de datos para exportar');
        return;
      }

      const pick = (obj, ...keys) => {
        if (!obj) return undefined;
        for (const k of keys) {
          if (obj[k] !== undefined && obj[k] !== null) return obj[k];
        }
        return undefined;
      };

      const fmtFecha = (f) => {
        if (!f) return '-';
        try {
          const s = String(f);
          const d = new Date(f);
          if (!isNaN(d.getTime())) {
            const yyyy = d.getFullYear();
            const mm = String(d.getMonth() + 1).padStart(2, '0');
            const dd = String(d.getDate()).padStart(2, '0');
            return `${yyyy}-${mm}-${dd}`;
          }
          return s.split('T')[0];
        } catch {
          return String(f);
        }
      };

      const fmtDateTime = (f) => {
        if (!f) return '-';
        try {
          const d = new Date(f);
          if (!isNaN(d.getTime())) return d.toLocaleString();
        } catch {}
        return String(f);
      };

      const porGrupo = new Map();
      todos.forEach((r) => {
        const idProd = String(pick(r, 'idproducto', 'idProducto', 'IdProducto') ?? '0').trim();
        const numLote = String(pick(r, 'numLote', 'NumLote', 'numeroLote') ?? 'N/A').trim();
        const key = `${idProd}__${numLote.toUpperCase()}`;
        if (!porGrupo.has(key)) porGrupo.set(key, []);
        porGrupo.get(key).push(r);
      });

      const data = [];
      let contador = 1;

      const gruposOrdenados = Array.from(porGrupo.entries()).sort((a, b) => a[0].localeCompare(b[0]));

      gruposOrdenados.forEach(([key, arr]) => {
        const first = arr[0];
        const idProd = String(pick(first, 'idproducto', 'idProducto') ?? '0').trim();
        const numLote = String(pick(first, 'numLote', 'NumLote') ?? 'N/A').trim();
        const cantExist = Math.max(...arr.map((r) => parseFloat(pick(r, 'cantExistencial', 'CantExistencial') ?? 0) || 0));

        const getConteo = (r) =>
          Number(pick(r, 'conteo', 'Conteo', 'num_conteo', 'numConteo', 'NUM_CONTEO') || 1);

        const c1 = arr.filter((r) => getConteo(r) === 1).reduce((s, r) => s + (parseFloat(pick(r, 'cant_Nueva', 'Cant_Nueva') ?? 0) || 0), 0);
        const c2 = arr.filter((r) => getConteo(r) === 2).reduce((s, r) => s + (parseFloat(pick(r, 'cant_Nueva', 'Cant_Nueva') ?? 0) || 0), 0);
        const c3 = arr.filter((r) => getConteo(r) === 3).reduce((s, r) => s + (parseFloat(pick(r, 'cant_Nueva', 'Cant_Nueva') ?? 0) || 0), 0);

        const total = c3 > 0 ? c3 : c2 > 0 ? c2 : c1 > 0 ? c1 : 0;
        const dif = total - cantExist;
        const hechos = [c1, c2, c3].filter((v) => v > 0).length;
        const recon = dif !== 0 && hechos < 3 ? 'SI' : 'NO';

        const ubicaciones = [...new Set(arr.map((r) => pick(r, 'ubicacion', 'Ubicacion')).filter((u) => u && u !== '-'))];
        const usuarios = [...new Set(arr.map((r) => pick(r, 'EmpleadoRegistro', 'empleadoRegistro', 'empleado', 'UsuarioRegistro', 'usuarioRegistro')).filter(Boolean))];
        const sucursalesDest = [...new Set(arr.map((r) => pick(r, 'sucursal_destino')).filter(Boolean))];

        const detalleConteo = (n) =>
          arr
            .filter((r) => Number(pick(r, 'conteo') || 1) === n && (parseFloat(pick(r, 'cant_Nueva', 'Cant_Nueva') ?? 0) || 0) > 0)
            .map((r) => {
              const u = pick(r, 'EmpleadoRegistro', 'empleadoRegistro', 'empleado', 'UsuarioRegistro');
              const ub = pick(r, 'ubicacion', 'Ubicacion') || '-';
              const f = fmtDateTime(pick(r, 'fechaRegistro', 'FechaRegistro'));
              return `${u || '-'} (${ub}, ${f})`;
            })
            .join(' / ') || '-';

        const obtenerAlmacenDelGrupo = () => {
          const regConAlmacen = arr.find((r) => {
            const v = pick(r, 'idtipoalmacen', 'idTipoAlmacen', 'idalmacen');
            return v != null && String(v).trim() !== '';
          });
          if (regConAlmacen) {
            return String(pick(regConAlmacen, 'idtipoalmacen', 'idTipoAlmacen', 'idalmacen')).trim();
          }
          return '-';
        };

        const valorizadoGrupo = arr.reduce((s, r) => {
          const c = parseFloat(pick(r, 'cant_Nueva', 'Cant_Nueva') ?? 0) || 0;
          const p = parseFloat(pick(r, 'precio', 'Precio', 'precioc') ?? 0) || 0;
          return s + c * p;
        }, 0);

        data.push({
          '#': contador++,
          Tipo_Inventario: tipoInventario || 'N/A',
          Almacen: obtenerAlmacenDelGrupo(),
          Codigo_Barras: pick(first, 'codigoBarra', 'CodigoBarra', 'codigobarra') || '-',
          idproducto: idProd,
          Producto: pick(first, 'descripcion', 'Descripcion') || 'Sin descripción',
          Lote: numLote,
          Fecha_Recepcion: fmtFecha(pick(first, 'fechaRecepcion', 'FechaRecepcion')),
          Sucursal_Origen: pick(first, 'nombresucursal', 'nombresucursal_logueado') || '-',
          Sucursal_Destino: sucursalesDest.length > 0 ? sucursalesDest.join(' / ') : '-',
          Ubicaciones: ubicaciones.length > 0 ? ubicaciones.join(' / ') : '-',
          Cantidad_Existencial: cantExist,
          Cantidad_Registrada_Total: total,
          diferencial: dif,
          Valorizado: valorizadoGrupo,
          Conteo_1: c1,
          Conteo_2: c2,
          Conteo_3: c3,
          Reconteo_Requerido: recon,
          Detalle_Conteo_1: detalleConteo(1),
          Detalle_Conteo_2: detalleConteo(2),
          Detalle_Conteo_3: detalleConteo(3),
          Usuarios_Que_Aportaron: usuarios.length > 0 ? usuarios.join(' / ') : '-',
          Fecha_Registro: fmtDateTime(pick(first, 'fechaRegistro', 'FechaRegistro')),
          Fecha_Actualizacion: fmtDateTime(pick(first, 'fechaActualizacion', 'FechaActualizacion')),
        });
      });

      data.sort((a, b) => {
        const va = parseFloat(a.Cantidad_Registrada_Total) || 0;
        const vb = parseFloat(b.Cantidad_Registrada_Total) || 0;
        return vb - va;
      });
      data.forEach((row, idx) => { row['#'] = idx + 1; });

      const ws = XLSX.utils.json_to_sheet(data);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Inventario');

      ws['!cols'] = [
        { wch: 5 }, { wch: 14 }, { wch: 20 }, { wch: 15 }, { wch: 10 }, { wch: 40 },
        { wch: 14 }, { wch: 14 }, { wch: 25 }, { wch: 22 }, { wch: 25 },
        { wch: 14 }, { wch: 18 }, { wch: 14 }, { wch: 14 },
        { wch: 10 }, { wch: 10 }, { wch: 10 },
        { wch: 14 }, { wch: 35 }, { wch: 35 }, { wch: 35 },
        { wch: 30 }, { wch: 20 }, { wch: 20 },
      ];

      const excelBase64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });
      const fileName = `Inventario_${sessionId}.xlsx`;
      const fileUri = FileSystem.cacheDirectory + fileName;

      await FileSystem.writeAsStringAsync(fileUri, excelBase64, {
        encoding: FileSystem.EncodingType.Base64,
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, {
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          dialogTitle: 'Compartir inventario',
        });
      } else {
        Alert.alert('Error', 'No se puede compartir en este dispositivo');
      }
    } catch (error) {
      console.error('Error:', error);
      Alert.alert('Error', 'No se pudo exportar: ' + error.message);
    } finally {
      setProcesando(false);
      setProcesandoTexto('');
    }
  };

  const totalUnits = itemsFiltrados.reduce((sum, i) => sum + (i.cantidad_nueva || 0), 0);

  if (isLoading) {
    return (
      <View style={styles.centerContainer}>
        <Text>Cargando productos...</Text>
      </View>
    );
  }

  if (showScanner) {
    const conteoParaScanner = Number(
      inventarioActivo?.conteo_actual || conteoActual || 1
    );
    return (
      <ScannerScreen
        onScan={addItem}
        onClose={() => setShowScanner(false)}
        navigation={navigation}
        user={user}
        idaperturainventario={inventarioActivo?.idaperturainventario || null}
        inventarioActivo={inventarioActivo}
        conteoActual={conteoParaScanner}
      />
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.userName}>👤 {user?.empleado || user?.name || user?.username || 'Usuario'}</Text>
          <Text style={styles.userRole}>📛 Rol: {user?.role || 'Sin rol'}</Text>
          {user?.sucursalNombre && (
            <Text style={styles.sucursalLogueado}>🏢 Sucursal: {user.sucursalNombre}</Text>
          )}
          {inventarioActivo?.nombre_almacen ? (
            <Text style={styles.almacenHeader}>🏬 Almacén: {inventarioActivo.nombre_almacen}</Text>
          ) : almacenesSeleccionados.length > 0 ? (
            <Text style={styles.almacenHeader}>
              🏬 Almacén: {almacenesSeleccionados.map((a) => a.descripcion).join(', ')}
            </Text>
          ) : null}
          {conteoActual > 1 && (
            <Text style={styles.conteoBadge}>🔁 Conteo {conteoActual}</Text>
          )}
        </View>
        <TouchableOpacity onPress={handleSalir}>
          <Text style={styles.logoutText}>🚪 Salir</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={itemsFiltrados}
        keyExtractor={(item) => item.codigobarra}
        contentContainerStyle={{ paddingBottom: 15 }}
        showsVerticalScrollIndicator={true}
        keyboardShouldPersistTaps="handled"
        style={{ flex: 1 }}
        ListHeaderComponent={
          <>
            {isAdmin && (
              <View style={styles.adminPanel}>
                <TouchableOpacity
                  style={styles.adminHeaderTouchable}
                  onPress={() => setAdminPanelExpanded(!adminPanelExpanded)}
                  activeOpacity={0.7}
                >
                  <View style={styles.adminTitleRow}>
                    <Text style={styles.adminTitle}>🎮 Panel de Control</Text>
                    <View style={styles.collapseToggleBadge}>
                      <Text style={styles.collapseToggleText}>
                        {adminPanelExpanded ? '▲ Ocultar' : '▼ Ver panel'}
                      </Text>
                    </View>
                  </View>

                  {!adminPanelExpanded && (
                    <View style={styles.adminCompactSummary}>
                      <Text
                        style={[
                          styles.compactBadgeText,
                          inventarioEstado === 'INICIADO' && styles.compactBadgeVerde,
                          inventarioEstado === 'FINALIZADO' && styles.compactBadgeRojo,
                          inventarioEstado === 'PENDIENTE' && styles.compactBadgeAmarillo,
                        ]}
                      >
                        {inventarioEstado === 'INICIADO' ? '🟢 INICIADO' : inventarioEstado === 'FINALIZADO' ? '🔴 FINALIZADO' : '🟡 PENDIENTE'}
                      </Text>
                      <Text style={styles.compactDivider}>•</Text>
                      <Text style={styles.compactDetailText}>
                        {tipoInventario === 'TOTAL' ? '📦 TOTAL' : '📋 CICLICO'}
                      </Text>
                      <Text style={styles.compactDivider}>•</Text>
                      <Text style={[styles.compactDetailText, { flexShrink: 1 }]} numberOfLines={1}>
                        {`Conteo ${conteoActual}`}
                      </Text>
                    </View>
                  )}
                </TouchableOpacity>

                {adminPanelExpanded && (
                  <>
                    <View style={styles.estadoBadge}>
                      <Text
                        style={[
                          styles.estadoBadgeText,
                          inventarioEstado === 'INICIADO' && styles.estadoBadgeVerde,
                          inventarioEstado === 'FINALIZADO' && styles.estadoBadgeRojo,
                          inventarioEstado === 'PENDIENTE' && styles.estadoBadgeAmarillo,
                        ]}
                      >
                        {inventarioEstado === 'INICIADO' ? '🟢 INICIADO' : inventarioEstado === 'FINALIZADO' ? '🔴 FINALIZADO' : '🟡 PENDIENTE'}
                        {inventarioEstado === 'INICIADO' && ` · Conteo ${conteoActual}`}
                      </Text>
                    </View>

                    <View style={styles.tipoSelector}>
                      <Text style={styles.tipoLabel}>Tipo de inventario:</Text>
                      <View style={styles.tipoButtons}>
                        <TouchableOpacity
                          style={[styles.tipoButton, tipoInventario === 'PARCIAL' && styles.tipoButtonActive, inventarioEstado === 'INICIADO' && styles.tipoButtonDisabled]}
                          onPress={() => handleCambiarTipo('PARCIAL')}
                          disabled={inventarioEstado === 'INICIADO'}
                        >
                          <Text style={[styles.tipoButtonText, tipoInventario === 'PARCIAL' && styles.tipoButtonTextActive]}>📋 CICLICO</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.tipoButton, tipoInventario === 'TOTAL' && styles.tipoButtonActive, inventarioEstado === 'INICIADO' && styles.tipoButtonDisabled]}
                          onPress={() => handleCambiarTipo('TOTAL')}
                          disabled={inventarioEstado === 'INICIADO'}
                        >
                          <Text style={[styles.tipoButtonText, tipoInventario === 'TOTAL' && styles.tipoButtonTextActive]}>📦 TOTAL</Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    <View style={styles.tipoSelector}>
                      <Text style={styles.tipoLabel}>Tipo de almacén:</Text>
                      <TouchableOpacity
                        style={[styles.almacenSelector, inventarioEstado === 'INICIADO' && styles.tipoButtonDisabled]}
                        onPress={() => setModalAlmacenVisible(true)}
                        disabled={inventarioEstado === 'INICIADO' || cargandoAlmacenes || almacenes.length === 0}
                      >
                        <Text style={styles.almacenSelectorText} numberOfLines={1}>
                          {cargandoAlmacenes
                            ? 'Cargando...'
                            : almacenesSeleccionados.length === 0
                            ? 'Seleccionar almacén(es)'
                            : almacenesSeleccionados.length === 1
                            ? `${estaHabilitado(almacenesSeleccionados[0]) ? '🏬' : '🔒'} ${almacenesSeleccionados[0].descripcion}`
                            : `🏬 ${almacenesSeleccionados.length} almacenes seleccionados`}
                        </Text>
                        <Text style={styles.almacenSelectorIcon}>▼</Text>
                      </TouchableOpacity>

                      {almacenesSeleccionados.length > 1 && (
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                          {almacenesSeleccionados.map((a) => (
                            <View key={a.idAlmacen} style={{ backgroundColor: '#3498db', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 }}>
                              <Text style={{ color: '#fff', fontSize: 10, fontWeight: 'bold' }}>{a.descripcion}</Text>
                            </View>
                          ))}
                        </View>
                      )}
                    </View>

                    <View style={styles.adminButtons}>
                      {(inventarioEstado === 'PENDIENTE' || inventarioEstado === 'FINALIZADO') && (
                        <TouchableOpacity style={styles.iniciarButton} onPress={handleIniciarInventario} disabled={loadingAccion}>
                          <Text style={styles.adminButtonText}>
                            {loadingAccion ? '⏳ Procesando...' : '🚀 INICIAR INVENTARIO'}
                          </Text>
                        </TouchableOpacity>
                      )}

                      {inventarioEstado === 'INICIADO' && (
                        <TouchableOpacity style={styles.finalizarButton} onPress={handleFinalizarInventario} disabled={loadingAccion}>
                          <Text style={styles.adminButtonText}>
                            {loadingAccion ? '⏳ Procesando...' : '🏁 FINALIZAR INVENTARIO'}
                          </Text>
                        </TouchableOpacity>
                      )}

                      {inventarioEstado === 'FINALIZADO' && (
                        <View style={styles.finalizadoMensajeContainer}>
                          <Text style={styles.finalizadoMensajeTexto}>🔒 El inventario ya fue finalizado.</Text>
                          <Text style={styles.finalizadoMensajeSubtexto}>
                            Inicie un nuevo inventario presionando "INICIAR INVENTARIO".
                          </Text>
                        </View>
                      )}
                    </View>
                  </>
                )}
              </View>
            )}

            {isAdmin && (
              <View style={styles.viewSelector}>
                <TouchableOpacity
                  style={[styles.viewButton, viewMode === 'mis' && styles.activeButton]}
                  onPress={() => setViewMode('mis')}
                >
                  <Text style={styles.viewButtonText}>📱 Mis Productos</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.viewButton, viewMode === 'todos' && styles.activeButton]}
                  onPress={() => setViewMode('todos')}
                >
                  <Text style={styles.viewButtonText}>🌐 Todos los Productos</Text>
                </TouchableOpacity>
              </View>
            )}

            {!isAdmin && (
              <View style={styles.infoBanner}>
                <Text style={styles.infoText}>📱 Mostrando solo tus productos</Text>
                {inventarioEstado !== 'INICIADO' && (
                  <Text style={styles.infoTextAdvertencia}>
                    {inventarioEstado === 'PENDIENTE'
                      ? '⏳ Inventario no iniciado. Espere al administrador.'
                      : '🔒 Inventario finalizado. Ya no se pueden agregar productos.'}
                  </Text>
                )}
              </View>
            )}

            <View style={styles.searchContainer}>
              <TextInput
                style={styles.searchInput}
                placeholder="🔍 Buscar por código o nombre..."
                placeholderTextColor="#999"
                value={filtroProducto}
                onChangeText={setFiltroProducto}
                autoCapitalize="none"
                autoCorrect={false}
                clearButtonMode="while-editing"
              />
              {filtroProducto.length > 0 && (
                <TouchableOpacity
                  style={styles.searchClear}
                  onPress={() => setFiltroProducto('')}
                >
                  <Text style={styles.searchClearText}>✕</Text>
                </TouchableOpacity>
              )}
            </View>

            <View style={styles.statsRow}>
              <View style={styles.statBox}>
                <Text style={styles.statNumber}>{itemsFiltrados.length}</Text>
                <Text style={styles.statLabel}>Productos</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statNumber}>{totalUnits}</Text>
                <Text style={styles.statLabel}>Unidades</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statNumber}>{conteoActual}</Text>
                <Text style={styles.statLabel}>Conteo</Text>
              </View>
            </View>
          </>
        }
        renderItem={({ item }) => {
          const totalLotes = item.lotes?.length || 0;
          const mostrarTodos = productosExpandidos[item.codigobarra] === true;
          const lotesAMostrar = mostrarTodos || totalLotes <= 3 ? item.lotes : item.lotes.slice(0, 3);

          return (
            <View style={styles.card}>
              <Text style={styles.barcode}>📷 {item.codigobarra}</Text>
              <Text style={styles.productName}>📝 {item.name?.substring(0, 50)}</Text>

              {item.lotes && item.lotes.length > 0 ? (
                <View style={styles.lotesContainer}>
                  <Text style={styles.lotesTitle}>
                    📦 {totalLotes} lote{totalLotes > 1 ? 's' : ''}:
                  </Text>

                  {lotesAMostrar.map((lote, idx) => (
                    <View key={`${item.codigobarra}-${lote.numLote}-${lote.conteo}-${idx}`} style={styles.loteRow}>
                      <Text style={styles.loteRowText} numberOfLines={1}>
                        🔢 {lote.numLote} <Text style={{ color: '#7f8c8d', fontSize: 9 }}>C{lote.conteo || 1}</Text>
                      </Text>
                      <Text style={styles.loteRowCant}>✨ {lote.cant_Nueva}</Text>
                      <Text style={styles.loteRowUbic} numberOfLines={1}>📍 {lote.ubicacion || '-'}</Text>
                    </View>
                  ))}

                  {totalLotes > 3 && (
                    <TouchableOpacity style={styles.verMasButton} onPress={() => toggleExpandir(item.codigobarra)}>
                      <Text style={styles.verMasText}>
                        {mostrarTodos ? '▲ Ver menos' : `▼ Ver ${totalLotes - 3} lote(s) más`}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              ) : (
                <Text style={styles.lote}>🔢 Lote: {item.lote}</Text>
              )}

              <Text style={styles.usuario}>👤 Usuario: {item.usuario}</Text>
              <Text style={styles.quantityNew}>✨ Cantidad total: {item.cantidad_nueva}</Text>
              {item.valorizadoTotal > 0 && (
                <Text style={{ fontSize: 10, color: '#8e44ad', fontWeight: 'bold', marginTop: 2 }}>
                  💰 Valorizado: {item.valorizadoTotal.toFixed(2)}
                </Text>
              )}

              <View style={styles.row}>
                <View style={styles.actionButtons}>
                  <TouchableOpacity
                    style={styles.editProductButton}
                    onPress={() => {
                      const conteoParaEditar = Number(
                        inventarioActivo?.conteo_actual || conteoActual || 1
                      );
                      navigation.navigate('EditProduct', {
                        barcode: item.codigobarra,
                        ubicacion: item.ubicaciones?.[0] || '-',
                        isNew: false,
                        user: user,
                        idaperturainventario: item.idaperturainventario,
                        idtipoalmacen: inventarioActivo?.idtipoalmacen || null,
                        conteoActual: conteoParaEditar,
                        inventarioActivo,
                      });
                    }}
                  >
                    <Text style={styles.editText}>✏️ Editar</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.deleteButton} onPress={() => deleteItem(item)}>
                    <Text style={styles.deleteText}>🗑️ Eliminar</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          );
        }}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            {filtroProducto.trim().length > 0 ? (
              <>
                <Text style={styles.emptyTitle}>🔍 Sin resultados</Text>
                <Text style={styles.emptyText}>
                  No hay productos que coincidan con "{filtroProducto}".
                </Text>
                <TouchableOpacity
                  style={{ marginTop: 12, paddingVertical: 8, paddingHorizontal: 16, backgroundColor: '#3498db', borderRadius: 8 }}
                  onPress={() => setFiltroProducto('')}
                >
                  <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 12 }}>Limpiar filtro</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <Text style={styles.emptyTitle}>📭 Sin productos</Text>
                <Text style={styles.emptyText}>Presione "Escanear" para agregar productos</Text>
              </>
            )}
          </View>
        }
      />

      <View style={[styles.buttonRow, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        <TouchableOpacity style={[styles.button, styles.scanButton]} onPress={() => setShowScanner(true)}>
          <Text style={styles.buttonText}>📷 Escanear</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.button, styles.exportButton]} onPress={exportToExcel}>
          <Text style={styles.buttonText}>📎 Exportar Excel</Text>
        </TouchableOpacity>
      </View>

      <Modal visible={modalAlmacenVisible} animationType="slide" transparent={true} onRequestClose={() => setModalAlmacenVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Seleccionar Almacén(es)</Text>
            <Text style={{ fontSize: 11, color: '#7f8c8d', textAlign: 'center', marginBottom: 10 }}>
              PT (Producto Terminado) solo · Los demás se pueden combinar
            </Text>
            <FlatList
              data={almacenes}
              keyExtractor={(item) => item.idAlmacen.toString()}
              renderItem={({ item }) => {
                const bloqueado = !estaHabilitado(item);
                const seleccionado = almacenesSeleccionados.some(
                  (a) => String(a.idAlmacen) === String(item.idAlmacen)
                );
                return (
                  <TouchableOpacity
                    style={[
                      styles.almacenOption,
                      seleccionado && styles.almacenOptionSelected,
                      bloqueado && styles.almacenOptionBloqueado,
                    ]}
                    onPress={() => {
                      if (bloqueado) {
                        Alert.alert('🔒 Almacén bloqueado', 'Este almacén está temporalmente deshabilitado.');
                        return;
                      }
                      toggleAlmacenSeleccionado(item);
                    }}
                  >
                    <Text
                      style={[
                        styles.almacenOptionText,
                        seleccionado && styles.almacenOptionTextSelected,
                        bloqueado && styles.almacenOptionTextBloqueado,
                      ]}
                    >
                      {seleccionado ? '☑️ ' : '☐ '}
                      {bloqueado ? '🔒 ' : '🏬 '}
                      {item.descripcion}
                      {bloqueado ? ' (Bloqueado)' : ''}
                    </Text>
                  </TouchableOpacity>
                );
              }}
              ListEmptyComponent={<Text style={styles.modalEmptyText}>No hay almacenes disponibles</Text>}
            />
            <TouchableOpacity style={styles.modalCloseButton} onPress={() => setModalAlmacenVisible(false)}>
              <Text style={styles.modalCloseButtonText}>Cerrar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <LoadingOverlay
        visible={procesando}
        texto={procesandoTexto}
        segundos={procesandoSegundos}
        progreso={procesandoProgreso}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingTop: 40, backgroundColor: '#f5f5f5' },
  centerContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', padding: 12, backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#ddd' },
  userName: { fontSize: 14, fontWeight: 'bold', color: '#2c3e50' },
  userRole: { fontSize: 12, color: '#7f8c8d', marginTop: 2 },
  sucursalLogueado: { fontSize: 12, color: '#3498db', marginTop: 2 },
  almacenHeader: { fontSize: 12, color: '#16a085', marginTop: 2, fontWeight: 'bold' },
  conteoBadge: { fontSize: 12, color: '#f39c12', fontWeight: 'bold', marginTop: 2 },
  logoutText: { color: '#e74c3c', fontWeight: 'bold', fontSize: 12 },

  adminPanel: { backgroundColor: '#2c3e50', margin: 10, padding: 12, borderRadius: 10, elevation: 3 },
  adminHeaderTouchable: { paddingVertical: 2 },
  adminTitleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  adminTitle: { color: '#fff', fontWeight: 'bold', fontSize: 15 },
  collapseToggleBadge: { backgroundColor: '#1abc9c', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  collapseToggleText: { color: '#fff', fontSize: 11, fontWeight: 'bold' },
  adminCompactSummary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', backgroundColor: '#34495e', paddingVertical: 6, paddingHorizontal: 8, borderRadius: 6, marginTop: 4 },
  compactBadgeText: { fontSize: 11, fontWeight: 'bold', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' },
  compactBadgeVerde: { backgroundColor: '#27ae60', color: '#fff' },
  compactBadgeRojo: { backgroundColor: '#e74c3c', color: '#fff' },
  compactBadgeAmarillo: { backgroundColor: '#f39c12', color: '#fff' },
  compactDivider: { color: '#7f8c8d', fontSize: 12, marginHorizontal: 4 },
  compactDetailText: { color: '#ecf0f1', fontSize: 11, fontWeight: 'bold' },
  estadoBadge: { alignItems: 'center', marginBottom: 12 },
  estadoBadgeText: { fontSize: 12, fontWeight: 'bold', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, overflow: 'hidden' },
  estadoBadgeVerde: { backgroundColor: '#27ae60', color: '#fff' },
  estadoBadgeRojo: { backgroundColor: '#e74c3c', color: '#fff' },
  estadoBadgeAmarillo: { backgroundColor: '#f39c12', color: '#fff' },
  tipoSelector: { backgroundColor: '#34495e', padding: 10, borderRadius: 8, marginBottom: 12 },
  tipoLabel: { color: '#fff', fontSize: 12, marginBottom: 8, fontWeight: 'bold' },
  tipoButtons: { flexDirection: 'row', gap: 10 },
  tipoButton: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 6, backgroundColor: '#ecf0f1' },
  tipoButtonActive: { backgroundColor: '#3498db' },
  tipoButtonDisabled: { opacity: 0.5 },
  tipoButtonText: { fontSize: 12, fontWeight: 'bold', color: '#7f8c8d' },
  tipoButtonTextActive: { color: '#fff' },
  almacenSelector: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#ecf0f1', paddingVertical: 12, paddingHorizontal: 12, borderRadius: 6 },
  almacenSelectorText: { flex: 1, fontSize: 12, fontWeight: 'bold', color: '#2c3e50' },
  almacenSelectorIcon: { fontSize: 12, color: '#7f8c8d', marginLeft: 8 },
  adminButtons: { marginBottom: 0 },
  iniciarButton: { backgroundColor: '#27ae60', padding: 12, borderRadius: 8, alignItems: 'center' },
  finalizarButton: { backgroundColor: '#e74c3c', padding: 12, borderRadius: 8, alignItems: 'center' },
  adminButtonText: { color: '#fff', fontWeight: 'bold', fontSize: 14 },
  finalizadoMensajeContainer: { backgroundColor: '#34495e', padding: 12, borderRadius: 8, alignItems: 'center' },
  finalizadoMensajeTexto: { color: '#f39c12', fontWeight: 'bold', fontSize: 14, marginBottom: 4 },
  finalizadoMensajeSubtexto: { color: '#ecf0f1', fontSize: 11, textAlign: 'center' },

  reconteoCard: { backgroundColor: '#fff3cd', margin: 10, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#ffeaa7' },
  reconteoTitle: { fontSize: 13, fontWeight: 'bold', color: '#856404', marginBottom: 8 },
  reconteoEmpty: { fontSize: 12, color: '#27ae60', fontStyle: 'italic' },
  reconteoRow: { paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  reconteoText: { fontSize: 11, color: '#2c3e50', fontWeight: '600' },

  viewSelector: { flexDirection: 'row', marginHorizontal: 10, marginVertical: 8, borderRadius: 8, backgroundColor: '#e0e0e0', overflow: 'hidden' },
  viewButton: { flex: 1, paddingVertical: 10, alignItems: 'center' },
  activeButton: { backgroundColor: '#3498db' },
  viewButtonText: { color: '#fff', fontWeight: 'bold', fontSize: 12 },
  infoBanner: { backgroundColor: '#e8f4fd', padding: 10, marginHorizontal: 10, marginVertical: 8, borderRadius: 8, alignItems: 'center' },
  infoText: { color: '#2c3e50', fontSize: 12 },
  infoTextAdvertencia: { color: '#e74c3c', fontSize: 11, marginTop: 4 },

  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    marginHorizontal: 10,
    marginTop: 6,
    marginBottom: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#ddd',
    paddingHorizontal: 10,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 8,
    fontSize: 13,
    color: '#2c3e50',
  },
  searchClear: {
    padding: 6,
  },
  searchClearText: {
    fontSize: 14,
    color: '#95a5a6',
    fontWeight: 'bold',
  },

  statsRow: { flexDirection: 'row', padding: 5, backgroundColor: '#fff', marginBottom: 5 },
  statBox: { flex: 1, alignItems: 'center' },
  statNumber: { fontSize: 14, fontWeight: 'bold', color: '#3498db' },
  statLabel: { fontSize: 10, color: '#7f8c8d', marginTop: 3 },
  card: { backgroundColor: '#fff', margin: 8, padding: 10, borderRadius: 8, elevation: 1 },
  barcode: { fontWeight: 'bold', fontSize: 13, color: '#2c3e50' },
  productName: { fontSize: 12, color: '#34495e', marginTop: 2 },
  lote: { fontSize: 10, color: '#7f8c8d', marginTop: 2 },
  usuario: { fontSize: 10, color: '#8e44ad', marginTop: 4 },
  quantityNew: { fontSize: 13, color: '#27ae60', fontWeight: 'bold', marginTop: 4 },
  lotesContainer: { marginTop: 6, backgroundColor: '#f8fafc', borderRadius: 6, padding: 6, borderLeftWidth: 3, borderLeftColor: '#3498db' },
  lotesTitle: { fontSize: 10, fontWeight: 'bold', color: '#2c3e50', marginBottom: 4 },
  loteRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 3, borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  loteRowText: { flex: 1.2, fontSize: 10, color: '#334155', fontWeight: '600' },
  loteRowCant: { flex: 0.8, fontSize: 10, color: '#27ae60', fontWeight: 'bold', textAlign: 'center' },
  loteRowUbic: { flex: 1, fontSize: 10, color: '#3498db', textAlign: 'right' },
  verMasButton: { marginTop: 4, paddingVertical: 4, alignItems: 'center' },
  verMasText: { fontSize: 10, color: '#3498db', fontWeight: 'bold' },
  row: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', marginTop: 8 },
  actionButtons: { flexDirection: 'row', gap: 6 },
  editProductButton: { backgroundColor: '#9b59b6', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 4 },
  deleteButton: { backgroundColor: '#e74c3c', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 4 },
  editText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
  deleteText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
  emptyContainer: { alignItems: 'center', padding: 30 },
  emptyTitle: { fontSize: 16, color: '#7f8c8d', marginBottom: 8 },
  emptyText: { fontSize: 13, color: '#95a5a6', textAlign: 'center' },
  buttonRow: { flexDirection: 'row', padding: 3, paddingBottom: 10, backgroundColor: '#fff', borderTopWidth: 1, borderColor: '#ddd', gap: 8 },
  button: { flex: 1, padding: 10, borderRadius: 8, alignItems: 'center' },
  scanButton: { backgroundColor: '#3498db' },
  exportButton: { backgroundColor: '#27ae60' },
  buttonText: { color: '#fff', fontWeight: 'bold', fontSize: 12 },
  bottomSpace: { height: 60 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' },
  modalContent: { backgroundColor: '#fff', borderRadius: 12, padding: 20, width: '88%', maxHeight: '75%' },
  modalTitle: { fontSize: 18, fontWeight: 'bold', textAlign: 'center', marginBottom: 5, color: '#2c3e50' },
  almacenOption: { padding: 15, borderBottomWidth: 1, borderBottomColor: '#eee', borderRadius: 8, marginBottom: 6, backgroundColor: '#f8fafc' },
  almacenOptionSelected: { backgroundColor: '#3498db' },
  almacenOptionBloqueado: { backgroundColor: '#f0f0f0', opacity: 0.6 },
  almacenOptionText: { fontSize: 15, color: '#2c3e50', fontWeight: '600' },
  almacenOptionTextSelected: { color: '#fff' },
  almacenOptionTextBloqueado: { color: '#95a5a6', fontStyle: 'italic' },
  modalEmptyText: { textAlign: 'center', color: '#95a5a6', padding: 20, fontSize: 13 },
  modalCloseButton: { marginTop: 15, padding: 12, backgroundColor: '#e74c3c', borderRadius: 8, alignItems: 'center' },
  modalCloseButtonText: { color: '#fff', fontSize: 14, fontWeight: 'bold' },

  loadingOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', zIndex: 9999, elevation: 9999 },
  loadingCard: { backgroundColor: '#fff', padding: 25, borderRadius: 14, alignItems: 'center', minWidth: 220, maxWidth: '80%', elevation: 10 },
  loadingTitle: { marginTop: 12, fontSize: 15, fontWeight: 'bold', color: '#2c3e50', textAlign: 'center' },
  loadingTimer: { marginTop: 8, fontSize: 14, color: '#7f8c8d', fontWeight: '600' },
  loadingProgress: { marginTop: 6, fontSize: 12, color: '#7f8c8d' },
  progressBarBg: { marginTop: 12, width: '100%', height: 8, backgroundColor: '#e0e0e0', borderRadius: 4, overflow: 'hidden' },
  progressBarFill: { height: 8, backgroundColor: '#3498db', borderRadius: 4 },
});