import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert, ActivityIndicator, ScrollView } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system';
import * as XLSX from 'xlsx';
import {
  getInventarioEstado,
  exportarExcelDrogueriaPorApertura,
  obtenerHistoricoTomaInventario,
  finalizarInventario,
  finalizarInventarioDrogueria,
  getTomaInventario,
  listarAlmacenes
} from '../services/api';

export default function SelectInventoryScreen({ navigation, route }) {
  const { user } = route.params;
  const [inventario, setInventario] = useState(null);
  const [inventariosActivos, setInventariosActivos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exportingId, setExportingId] = useState(null);
  const [reabriendoId, setReabriendoId] = useState(null);
  const [almacenesMap, setAlmacenesMap] = useState({});
  const isAdmin = user?.role === 'ADMINISTRADOR';

  useEffect(() => {
    cargarEstadoInventario();
  }, []);

  const cargarEstadoInventario = async () => {
    try {
      const data = await getInventarioEstado();

      try {
        const almacenesData = await listarAlmacenes();
        const listaAlmacenes = Array.isArray(almacenesData) ? almacenesData : almacenesData?.data || [];
        const map = {};
        listaAlmacenes.forEach((a) => {
          const id = a.idAlmacen ?? a.idalmacen ?? a.idtipoalmacen;
          const nombre = a.descripcion || a.nombre || a.descripcion_almacen || `Almacén ${id}`;
          if (id != null) map[String(id)] = nombre;
        });
        setAlmacenesMap(map);
      } catch (e) {
        console.error('Error cargando almacenes:', e);
      }

      if (data && data.success && data.data && Array.isArray(data.data)) {
        setInventariosActivos(data.data);

        const idSucursalUser = String(user?.sucursalId || user?.idsucursal || '').trim();
        const nombreSucursal = (user?.sucursalNombre || '').toLowerCase().trim();

        const inventarioSucursal = data.data.find((item) => {
          const idInv = String(item.idsucursal_inventario || '').trim();
          const nombreInv = (item.nombre_sucursal_inventario || '').toLowerCase().trim();
          
          if (idSucursalUser && idInv && idSucursalUser === idInv) return true;
          return nombreInv === nombreSucursal || (nombreInv && nombreSucursal && (nombreInv.includes(nombreSucursal) || nombreSucursal.includes(nombreInv)));
        });

        if (inventarioSucursal) {
          setInventario(inventarioSucursal);
        } else {
          setInventario(null);
        }
      } else if (data && data.estado) {
        setInventario(data);
        setInventariosActivos(data.estado === 'INICIADO' ? [data] : []);
      } else {
        setInventario(null);
        setInventariosActivos([]);
      }
    } catch (error) {
      console.error('Error:', error);
      Alert.alert('Error', 'No se pudo cargar el estado del inventario');
    } finally {
      setLoading(false);
    }
  };

  const obtenerNombreUbicacionDrogueria = (idubicacion) => {
    const id = Number(idubicacion);
    if (id === 100) return 'APROBADOS';
    if (id === 102) return 'BAJAS';
    if (id === 248) return 'DEVOLUCIONES';
    return id ? `Ubicación ${id}` : 'N/A';
  };

  // ==========================================
  // REABRIR INVENTARIO (solo admin) - GENERAL Y DROGUERÍA
  // ==========================================
  const handleReabrirInventario = (inv) => {
    const idApertura = inv?.idaperturainventario || inv?.id;
    if (!idApertura) {
      Alert.alert('Error', 'No se encontró el identificador de apertura.');
      return;
    }

    const conteoActual = Number(inv?.conteo_actual || 1);
    const nuevoConteo = conteoActual + 1;
    const esDrog =
      esSucursalDrogueria(inv?.idsucursal_inventario, inv?.nombre_sucursal_inventario) ||
      (inv?.idubicacion != null && !inv?.idtipoalmacen);

    if (conteoActual >= 3) {
      Alert.alert('⛔ Límite de conteos alcanzado', 'Ya se alcanzó el máximo de 3 conteos permitidos.');
      return;
    }

    Alert.alert(
      `🔁 Reabrir inventario — Conteo ${nuevoConteo}`,
      `Se reabrirá el inventario para el conteo ${nuevoConteo}.\n\n` +
      `🏢 Sucursal: ${inv?.nombre_sucursal_inventario || 'N/A'}\n` +
      `📋 Tipo: ${inv?.tipo || 'PARCIAL'}\n` +
      `🔁 Conteo anterior: ${conteoActual}\n\n` +
      (nuevoConteo === 3
        ? `⚠️ Este es el último conteo disponible (máximo 3).`
        : `ℹ️ Máximo permitido: 3 conteos.`),
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: `Reabrir para conteo ${nuevoConteo}`,
          onPress: async () => {
            setReabriendoId(idApertura);
            try {
              const result = esDrog
                ? await finalizarInventarioDrogueria(String(user?.id), idApertura, conteoActual, false)
                : await finalizarInventario(String(user?.id), idApertura, conteoActual, false);
              if (result?.success) {
                Alert.alert('✅ Inventario reabierto', `Conteo ${result.conteo_actual || nuevoConteo}.`);
                await cargarEstadoInventario();
              } else {
                Alert.alert('❌ Error', result?.mensaje || 'No se pudo reabrir');
              }
            } catch (e) {
              Alert.alert('❌ Error', e.message);
            } finally {
              setReabriendoId(null);
            }
          },
        },
      ]
    );
  };

  // ==========================================
  // EXPORTAR EXCEL (CONTEOS) - ORIGINAL
  // ==========================================
 const exportToExcel = async (inv) => {
  try {
    const todosRaw = await getTomaInventario(null);
    const idaperturainventario = inv?.idaperturainventario || inv?.id || null;

    const todos = idaperturainventario
      ? (todosRaw || []).filter((r) => String(r.idaperturainventario) === String(idaperturainventario))
      : todosRaw || [];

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
      } catch { return String(f); }
    };

    const fmtDateTime = (f) => {
      if (!f) return '-';
      try {
        const d = new Date(f);
        if (!isNaN(d.getTime())) return d.toLocaleString();
      } catch {}
      return String(f);
    };

    const getConteo = (r) => Number(pick(r, 'conteo', 'Conteo', 'num_conteo', 'numConteo', 'NUM_CONTEO') || 1);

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
      const c1 = arr.filter((r) => getConteo(r) === 1).reduce((s, r) => s + (parseFloat(pick(r, 'cant_Nueva', 'Cant_Nueva') ?? 0) || 0), 0);
      const c2 = arr.filter((r) => getConteo(r) === 2).reduce((s, r) => s + (parseFloat(pick(r, 'cant_Nueva', 'Cant_Nueva') ?? 0) || 0), 0);
      const c3 = arr.filter((r) => getConteo(r) === 3).reduce((s, r) => s + (parseFloat(pick(r, 'cant_Nueva', 'Cant_Nueva') ?? 0) || 0), 0);
      const total = c3 > 0 ? c3 : c2 > 0 ? c2 : c1 > 0 ? c1 : 0;
      const dif = total - cantExist;
      const hechos = [c1, c2, c3].filter((v) => v > 0).length;
      const recon = dif !== 0 && hechos < 4 ? 'SI' : 'NO';
      const ubicaciones = [...new Set(arr.map((r) => pick(r, 'ubicacion', 'Ubicacion')).filter((u) => u && u !== '-'))];
      const usuarios = [...new Set(arr.map((r) => pick(r, 'EmpleadoRegistro', 'empleadoRegistro', 'empleado', 'UsuarioRegistro', 'usuarioRegistro')).filter(Boolean))];
      const sucursalesDest = [...new Set(arr.map((r) => pick(r, 'sucursal_destino')).filter(Boolean))];

      const detalleConteo = (n) =>
        arr.filter((r) => getConteo(r) === n && (parseFloat(pick(r, 'cant_Nueva', 'Cant_Nueva') ?? 0) || 0) > 0)
          .map((r) => {
            const u = pick(r, 'EmpleadoRegistro', 'empleadoRegistro', 'empleado', 'UsuarioRegistro');
            const ub = pick(r, 'ubicacion', 'Ubicacion') || '-';
            const f = fmtDateTime(pick(r, 'fechaRegistro', 'FechaRegistro'));
            return `${u || '-'} (${ub}, ${f})`;
          }).join(' / ') || '-';

      data.push({
        '#': contador++,
        Tipo_Inventario: inv?.tipo || 'N/A',
        Almacen:  (() => {
  // 1) intentar desde el registro del grupo (tomainventario.idtipoalmacen)
  const idAlmReg =
    pick(first, 'idtipoalmacen', 'idTipoAlmacen', 'idalmacen') ??
    pick(arr.find((r) => pick(r, 'idtipoalmacen', 'idTipoAlmacen', 'idalmacen') != null) || {}, 'idtipoalmacen', 'idTipoAlmacen', 'idalmacen');

  // 2) si no hay, usar el del inventario (fallback)
  const idAlm = idAlmReg != null && String(idAlmReg).trim() !== ''
    ? String(idAlmReg).trim()
    : (inv?.idtipoalmacen != null ? String(inv.idtipoalmacen).trim() : '-');

  return idAlm;
})(),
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

    // 🆕 ORDENAR POR Cantidad_Registrada_Total DE MAYOR A MENOR
    data.sort((a, b) => {
      const va = parseFloat(a.Cantidad_Registrada_Total) || 0;
      const vb = parseFloat(b.Cantidad_Registrada_Total) || 0;
      return vb - va;
    });

    // Renumerar el campo '#'
    data.forEach((row, idx) => { row['#'] = idx + 1; });

    // ==========================================
    // 🎨 GENERAR HTML (Excel lo abre como .xls)
    // ==========================================
    const hoy = new Date().toLocaleDateString('es-PE');
    const fechaDescarga = new Date().toLocaleString('es-PE');
    const horaInicio = inv?.fecha_inicio ? new Date(inv.fecha_inicio).toLocaleString('es-PE') : hoy;

    const headers = [
      '#', 'Tipo Inv.', 'Almacén', 'Código Barras', 'ID Producto', 'Producto', 'Lote',
      'Fecha Recepción', 'Sucursal Origen', 'Sucursal Destino', 'Ubicaciones',
      'Cant. Existencial', 'Cant. Registrada', 'Diferencial',
      'Conteo 1', 'Conteo 2', 'Conteo 3', 'Reconteo',
      'Detalle C1', 'Detalle C2', 'Detalle C3',
      'Usuarios', 'Fecha Registro', 'Fecha Actualización',
    ];

    let filasHtml = '';
    data.forEach((row, idx) => {
      const dif = parseFloat(row.diferencial) || 0;
      let colorDif = '#000000';
      let bgDif = '#FFFFFF';
      let signo = '';
      if (dif > 0) {
        colorDif = '#1E7E34';
        bgDif = '#D4EDDA';
        signo = '+';
      } else if (dif < 0) {
        colorDif = '#C0392B';
        bgDif = '#F8D7DA';
      }

      const bgFila = idx % 2 === 0 ? '#FFFFFF' : '#F9FAFB';

      // 🎨 Atributos HTML clásicos + CSS inline (Excel los lee mejor)
      filasHtml += `
        <tr bgcolor="${bgFila}">
          <td style="border: 1px solid #CBD5E1; text-align: center; font-size: 10px; padding: 4px;">${row['#']}</td>
          <td style="border: 1px solid #CBD5E1; text-align: center; font-size: 10px; padding: 4px;">${row.Tipo_Inventario}</td>
          <td style="border: 1px solid #CBD5E1; font-size: 10px; padding: 4px;">${row.Almacen}</td>
          <td style="border: 1px solid #CBD5E1; text-align: center; font-size: 10px; padding: 4px; font-family: Consolas, monospace;">${row.Codigo_Barras}</td>
          <td style="border: 1px solid #CBD5E1; text-align: center; font-size: 10px; padding: 4px;">${row.idproducto}</td>
          <td style="border: 1px solid #CBD5E1; font-size: 10px; padding: 4px;">${row.Producto}</td>
          <td style="border: 1px solid #CBD5E1; text-align: center; font-size: 10px; padding: 4px; font-family: Consolas, monospace;">${row.Lote}</td>
          <td style="border: 1px solid #CBD5E1; text-align: center; font-size: 10px; padding: 4px;">${row.Fecha_Recepcion}</td>
          <td style="border: 1px solid #CBD5E1; font-size: 10px; padding: 4px;">${row.Sucursal_Origen}</td>
          <td style="border: 1px solid #CBD5E1; font-size: 10px; padding: 4px;">${row.Sucursal_Destino}</td>
          <td style="border: 1px solid #CBD5E1; font-size: 10px; padding: 4px;">${row.Ubicaciones}</td>
          <td style="border: 1px solid #CBD5E1; text-align: right; font-size: 10px; padding: 4px;">${row.Cantidad_Existencial}</td>
          <td style="border: 1px solid #CBD5E1; text-align: right; font-size: 10px; padding: 4px; font-weight: bold;">${row.Cantidad_Registrada_Total}</td>
          <td bgcolor="${bgDif}" style="border: 1px solid #CBD5E1; text-align: right; font-size: 10px; padding: 4px; color: ${colorDif}; background-color: ${bgDif}; font-weight: bold;">${signo}${dif}</td>
          <td style="border: 1px solid #CBD5E1; text-align: right; font-size: 10px; padding: 4px;">${row.Conteo_1}</td>
          <td style="border: 1px solid #CBD5E1; text-align: right; font-size: 10px; padding: 4px;">${row.Conteo_2}</td>
          <td style="border: 1px solid #CBD5E1; text-align: right; font-size: 10px; padding: 4px;">${row.Conteo_3}</td>
          <td style="border: 1px solid #CBD5E1; text-align: center; font-size: 10px; padding: 4px;">${row.Reconteo_Requerido}</td>
          <td style="border: 1px solid #CBD5E1; font-size: 10px; padding: 4px;">${row.Detalle_Conteo_1}</td>
          <td style="border: 1px solid #CBD5E1; font-size: 10px; padding: 4px;">${row.Detalle_Conteo_2}</td>
          <td style="border: 1px solid #CBD5E1; font-size: 10px; padding: 4px;">${row.Detalle_Conteo_3}</td>
          <td style="border: 1px solid #CBD5E1; font-size: 10px; padding: 4px;">${row.Usuarios_Que_Aportaron}</td>
          <td style="border: 1px solid #CBD5E1; text-align: center; font-size: 10px; padding: 4px;">${row.Fecha_Registro}</td>
          <td style="border: 1px solid #CBD5E1; text-align: center; font-size: 10px; padding: 4px;">${row.Fecha_Actualizacion}</td>
        </tr>
      `;
    });

    // 🎨 Cabecera con atributos HTML clásicos
    const headersHtml = headers
      .map((h) => `<th bgcolor="#1A5490" style="background-color: #1A5490; color: #FFFFFF; font-size: 10px; font-weight: bold; text-align: center; padding: 8px 4px; border: 1px solid #1A365D; vertical-align: middle;">${h}</th>`)
      .join('');

    const htmlContent = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta http-equiv="Content-Type" content="text/html; charset=utf-8" />
        <style>
          body { font-family: Arial, sans-serif; }
          table { border-collapse: collapse; }
          .titulo-principal {
            background-color: #1A5490;
            color: #FFFFFF;
            font-size: 14px;
            font-weight: bold;
            text-align: center;
            padding: 10px;
            border: 2px solid #1A5490;
            letter-spacing: 1px;
          }
          .meta-label {
            background-color: #E8EEF5;
            color: #1A5490;
            font-size: 10px;
            font-weight: bold;
            padding: 5px 6px;
            border: 1px solid #B8C9DC;
          }
          .meta-valor {
            background-color: #FFFFFF;
            font-size: 10px;
            padding: 5px 6px;
            border: 1px solid #B8C9DC;
          }
        </style>
      </head>
      <body>
        <table border="1" cellpadding="4" cellspacing="0" width="100%">
          <tr>
            <td colspan="${headers.length}" bgcolor="#1A5490" class="titulo-principal">REPORTE DE INVENTARIO</td>
          </tr>
          <tr>
            <td colspan="2" bgcolor="#E8EEF5" class="meta-label">Tipo:</td>
            <td colspan="4" class="meta-valor">${inv?.tipo || 'N/A'}</td>
            <td colspan="2" bgcolor="#E8EEF5" class="meta-label">Apertura:</td>
            <td colspan="4" class="meta-valor">${idaperturainventario || 'N/A'}</td>
            <td colspan="2" bgcolor="#E8EEF5" class="meta-label">Sucursal:</td>
            <td colspan="4" class="meta-valor">${inv?.nombre_sucursal_inventario || 'N/A'}</td>
            <td colspan="2" bgcolor="#E8EEF5" class="meta-label">Conteo:</td>
            <td colspan="4" class="meta-valor">${inv?.conteo_actual || 1}</td>
          </tr>
          <tr>
            <td colspan="2" bgcolor="#E8EEF5" class="meta-label">Fecha Inicio:</td>
            <td colspan="4" class="meta-valor">${horaInicio}</td>
            <td colspan="2" bgcolor="#E8EEF5" class="meta-label">Fecha Descarga:</td>
            <td colspan="4" class="meta-valor">${fechaDescarga}</td>
            <td colspan="2" bgcolor="#E8EEF5" class="meta-label">Registros:</td>
            <td colspan="4" class="meta-valor">${data.length}</td>
            <td colspan="6" class="meta-valor"></td>
          </tr>
          <tr><td colspan="${headers.length}" style="height: 8px;"></td></tr>
          <tr>${headersHtml}</tr>
          ${filasHtml}
        </table>
      </body>
      </html>
    `;

    // ==========================================
    // GUARDAR COMO .xls (HTML)
    // ==========================================
    const fileName = `Inventario_${idaperturainventario}.xls`;
    const fileUri = FileSystem.cacheDirectory + fileName;

    await FileSystem.writeAsStringAsync(fileUri, htmlContent, {
      encoding: FileSystem.EncodingType.UTF8,
    });

    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(fileUri, {
        mimeType: 'application/vnd.ms-excel',
        dialogTitle: 'Compartir inventario',
      });
    } else {
      Alert.alert('Error', 'No se puede compartir en este dispositivo');
    }
  } catch (error) {
    console.error('Error:', error);
    Alert.alert('Error', 'No se pudo exportar: ' + error.message);
  }
};
  // ==========================================
  // FORMATO OFICIAL (NO DROGUERÍA) - ORIGINAL
  // ==========================================
  const handleExportarExcelFormato = async (inv) => {
    const idApertura = inv?.idaperturainventario || inv?.id;
    if (!idApertura) {
      Alert.alert('Error', 'No se encontró el identificador de apertura.');
      return;
    }

    setExportingId(idApertura);
    try {
      const urlLogo = 'https://drive.usercontent.google.com/download?id=14E2B3ANYoAygTxZI7iv4K24VNpVue_Ep&export=view&authuser=0';
      const dataApi = await obtenerHistoricoTomaInventario(idApertura);

      if (!dataApi || dataApi.length === 0) {
        Alert.alert('Aviso', 'No hay datos en el histórico para exportar');
        setExportingId(null);
        return;
      }

      let filasHtml = '';
      dataApi.forEach((item, index) => {
        const stockSistema = parseFloat(item.cantExistencial) || 0;
        const stockFisico = parseFloat(item.cant_Nueva) || 0;
        const diferencia = stockFisico - stockSistema;
        let fechaVcto = '';
        if (item.fechaValidez) {
          const dateStr = String(item.fechaValidez).split('T')[0];
          const parts = dateStr.split('-');
          if (parts.length === 3) fechaVcto = `${parts[2]}/${parts[1]}/${parts[0]}`;
          else fechaVcto = dateStr;
        }
        let colorDif = 'black';
        if (diferencia > 0) colorDif = 'blue';
        if (diferencia < 0) colorDif = 'red';

        filasHtml += `
          <tr>
            <td style="border: 1px solid #000; text-align: center; font-size: 10px;">${index + 1}</td>
            <td style="border: 1px solid #000; text-align: center; font-size: 10px;">${item.idproducto}</td>
            <td style="border: 1px solid #000; font-size: 10px;">${item.descripcion}</td>
            <td style="border: 1px solid #000; font-size: 10px;">${item.laboratorio || ''}</td>
            <td style="border: 1px solid #000; text-align: center; font-size: 10px;">${fechaVcto}</td>
            <td style="border: 1px solid #000; text-align: center; font-size: 10px;">${item.numLote || ''}</td>
            <td style="border: 1px solid #000; text-align: right; font-size: 10px;">${stockSistema}</td>
            <td style="border: 1px solid #000; text-align: right; font-size: 10px;">${stockFisico}</td>
            <td style="border: 1px solid #000; text-align: right; font-size: 10px; color: ${colorDif}; font-weight: bold;">${diferencia}</td>
            <td style="border: 1px solid #000; font-size: 10px;"></td>
          </tr>
        `;
      });

      const hoy = new Date().toLocaleDateString('es-PE');
      const horaInicio = inv.fecha_inicio ? new Date(inv.fecha_inicio).toLocaleString('es-PE') : hoy;
      const fechaDescarga = new Date().toLocaleString('es-PE');

      const htmlContent = `
        <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
        <head>
          <meta http-equiv="Content-Type" content="text/html; charset=utf-8" />
          <style>
            table { border-collapse: collapse; font-family: Arial, sans-serif; }
            .celda-header { border: 1px solid #000; padding: 4px; font-size: 10px; font-weight: bold; background-color: #f2f2f2; }
            .celda-normal { border: 1px solid #000; padding: 4px; font-size: 10px; }
            .cuadro-logo { border: 1px solid #000; text-align: center; vertical-align: middle; height: 80px; }
          </style>
        </head>
        <body>
          <table width="100%">
            <tr>
              <td rowspan="3" class="cuadro-logo" style="width: 15%; height: 80px;">
                 <img src="${urlLogo}" width="90" height="80" style="display: block; margin: 0 auto; object-fit: contain;" />
              </td>
              <td colspan="6" style="border: 1px solid #000; text-align: center; font-weight: bold; font-size: 14px; height: 40px;">HOJA DE TOMA DE INVENTARIO</td>
              <td colspan="2" class="celda-normal" style="width: 20%;"><b>Código:</b> F.QF.GF.003</td>
            </tr>
            <tr>
              <td colspan="3" class="celda-header">Tipo de documento:</td>
              <td colspan="3" class="celda-normal">Formato</td>
              <td class="celda-normal"><b>Versión:</b> 01</td>
            </tr>
            <tr>
              <td colspan="3" class="celda-header">Proceso:</td>
              <td colspan="3" class="celda-normal">Gestión Farmacéutica</td>
              <td class="celda-normal"><b>Páginas:</b> 1</td>
            </tr>
            <tr>
              <td colspan="2" class="celda-header" style="text-align: center;">Elaborado por:</td>
              <td colspan="3" class="celda-header" style="text-align: center;">Revisado por:</td>
              <td colspan="4" class="celda-header" style="text-align: center;">Aprobado por:</td>
            </tr>
            <tr>
              <td colspan="2" class="celda-normal" style="text-align: center;">Director Técnico</td>
              <td colspan="3" class="celda-normal" style="text-align: center;">Representante legal</td>
              <td colspan="4" class="celda-normal" style="text-align: center;">Representante legal</td>
            </tr>
            <tr>
              <td colspan="2" class="celda-normal" style="text-align: center;">Fecha: ${hoy}</td>
              <td colspan="3" class="celda-normal" style="text-align: center;">Fecha: ${hoy}</td>
              <td colspan="4" class="celda-normal" style="text-align: center;">Fecha: ${hoy}</td>
            </tr>
            <tr>
              <td colspan="2" class="celda-normal" style="font-weight: bold;">Fecha de Inventario:</td>
              <td colspan="7" class="celda-normal">${horaInicio}</td>
            </tr>
            <tr>
              <td colspan="9" class="celda-normal" style="text-align: right; font-style: italic; font-size: 12px;">Fecha de Descarga: ${fechaDescarga}</td>
            </tr>
            <tr>
              <td class="celda-header" style="width: 5%; text-align: center;">Ítem</td>
              <td class="celda-header" style="width: 10%; text-align: center;">Código</td>
              <td class="celda-header" style="width: 35%; text-align: center;">Descripción</td>
              <td class="celda-header" style="width: 15%; text-align: center;">Laboratorio</td>
              <td class="celda-header" style="width: 10%; text-align: center;">Fecha de Vcto</td>
              <td class="celda-header" style="width: 10%; text-align: center;">Lote</td>
              <td class="celda-header" style="width: 8%; text-align: center;">Stock sistema (und)</td>
              <td class="celda-header" style="width: 8%; text-align: center;">Stock físico (und)</td>
              <td class="celda-header" style="width: 8%; text-align: center;">Diferencia</td>
              <td class="celda-header" style="width: 15%; text-align: center;">Observaciones</td>
            </tr>
            ${filasHtml}
          </table>
        </body>
        </html>
      `;

      const fileName = `TomaInventario_${idApertura}.xls`;
      const fileUri = FileSystem.documentDirectory + fileName;
      await FileSystem.writeAsStringAsync(fileUri, htmlContent, { encoding: FileSystem.EncodingType.UTF8 });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, {
          mimeType: 'application/vnd.ms-excel',
          dialogTitle: 'Compartir Hoja de Toma de Inventario',
        });
      }
    } catch (error) {
      console.error('Error exportando Excel:', error);
      Alert.alert('Error', 'No se pudo exportar el Excel: ' + error.message);
    } finally {
      setExportingId(null);
    }
  };

  // ==========================================
  // EXPORTAR DROGUERÍA - ORIGINAL
  // ==========================================
  const handleExportarExcel = async (inv) => {
    const idApertura = inv?.idaperturainventario || inv?.id;
    if (!idApertura) {
      Alert.alert('Error', 'No se encontró el identificador de apertura de este inventario.');
      return;
    }

    setExportingId(idApertura);
    try {
      const result = await exportarExcelDrogueriaPorApertura(inv);

      if (result.success && result.fileUri) {
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(result.fileUri, {
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            dialogTitle: `Control Inventarios - ${inv.nombre_sucursal_inventario || 'Droguería'}`,
          });
        } else {
          Alert.alert('✅ Éxito', 'Reporte generado correctamente en el dispositivo.');
        }
      } else {
        Alert.alert('Aviso', result.message || 'No se pudo generar el reporte Excel');
      }
    } catch (error) {
      console.error('Error al exportar reporte Excel:', error);
      Alert.alert('Error', 'Ocurrió un error al procesar el reporte');
    } finally {
      setExportingId(null);
    }
  };

  const esSucursalDrogueria = (sucursalId, sucursalNombre) => {
    return Number(sucursalId) === 66 || (sucursalNombre || '').toUpperCase().includes('DROGUERIA');
  };

  const entrarAlInventario = (invSeleccionado) => {
    if (!invSeleccionado || invSeleccionado.estado !== 'INICIADO') {
      Alert.alert('Inventario no disponible', 'No hay un inventario activo en tu sucursal.');
      return;
    }

    if (!isAdmin) {
      const sucursalUsuario = user?.sucursalNombre || '';
      const sucursalInventario = invSeleccionado?.nombre_sucursal_inventario || '';
      if (sucursalUsuario !== sucursalInventario) {
        Alert.alert(
          '⛔ Sucursal no coincide',
          `Usted se logueó con: ${sucursalUsuario}\n\nEl inventario activo pertenece a: ${sucursalInventario}\n\nCierre sesión y vuelva a ingresar con la sucursal correcta.`,
          [{ text: 'OK' }]
        );
        return;
      }
    }

    const esDrog = esSucursalDrogueria(user?.sucursalId, user?.sucursalNombre) || 
                   esSucursalDrogueria(invSeleccionado?.idsucursal_inventario, invSeleccionado?.nombre_sucursal_inventario);
    const targetScreen = esDrog ? 'InventoryDrogueria' : 'Inventory';

    navigation.replace(targetScreen, {
      user: user,
      inventarioActivo: invSeleccionado,
    });
  };

  const crearNuevoInventario = () => {
    const esDrog = esSucursalDrogueria(user?.sucursalId, user?.sucursalNombre);
    const targetScreen = esDrog ? 'InventoryDrogueria' : 'Inventory';

    navigation.navigate(targetScreen, {
      user: user,
      crearNuevo: true,
    });
  };

  if (loading) {
    return (
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color="#3498db" />
        <Text style={styles.loadingText}>Cargando...</Text>
      </View>
    );
  }

  // 🆕 FILTRO DE INVENTARIOS DE LA SUCURSAL
  const idSucursalUser = String(user?.sucursalId || user?.idsucursal || '').trim();
  const nombreSucursalUser = (user?.sucursalNombre || '').toLowerCase().trim();

  const inventariosDeLaSucursal = inventariosActivos.filter((inv) => {
    if (inv.estado !== 'INICIADO') return false;
    const idInv = String(inv.idsucursal_inventario || '').trim();
    const nombreInv = (inv.nombre_sucursal_inventario || '').toLowerCase().trim();
    
    if (idSucursalUser && idInv && idSucursalUser === idInv) return true;
    return nombreInv === nombreSucursalUser || (nombreInv && nombreSucursalUser && (nombreInv.includes(nombreSucursalUser) || nombreSucursalUser.includes(nombreInv)));
  });

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
      <Text style={styles.title}>📋 Estado del Inventario</Text>
      <Text style={styles.subtitle}>👤 Usuario: {user?.empleado || user?.name}</Text>
      <Text style={styles.subtitle}>🏢 Sucursal logueada: {user?.sucursalNombre || 'Sin sucursal'}</Text>

      {isAdmin && inventariosActivos.length > 0 && (
        <View style={styles.inventariosContainer}>
          <Text style={styles.inventariosTitle}>📋 INVENTARIOS REGISTRADOS</Text>
          {inventariosActivos.map((inv, index) => {
            const nombreInv = (inv.nombre_sucursal_inventario || '').toLowerCase().trim();
            const nombreUser = (user?.sucursalNombre || '').toLowerCase().trim();
            const esSucursalActual = nombreInv === nombreUser || nombreInv.includes(nombreUser) || nombreUser.includes(nombreInv);
            const esDrog = esSucursalDrogueria(inv?.idsucursal_inventario, inv?.nombre_sucursal_inventario);
            const idApertura = inv.idaperturainventario || inv.id;
            const isExportingThis = exportingId === idApertura;
            const isReabriendoThis = reabriendoId === idApertura;
            const conteoActual = Number(inv.conteo_actual || 1);

            return (
              <TouchableOpacity
                key={index}
                style={[styles.inventarioItem, esSucursalActual && styles.inventarioItemActual]}
                onPress={() => {
                  if (inv.estado === 'INICIADO') {
                    entrarAlInventario(inv);
                  }
                }}
                disabled={inv.estado !== 'INICIADO'}
              >
                <View style={styles.inventarioHeader}>
                  <Text style={styles.inventarioNombre}>
                    {esSucursalActual ? '⭐ ' : '🏢 '} {inv.nombre_sucursal_inventario || 'Sin sucursal'}
                  </Text>
                  <Text style={[styles.inventarioEstado, inv.estado === 'INICIADO' && styles.estadoBadgeVerde, inv.estado === 'FINALIZADO' && styles.estadoBadgeRojo, inv.estado === 'PENDIENTE' && styles.estadoBadgeAmarillo]}>
                    {inv.estado === 'INICIADO' ? '🟢 EN CURSO' : inv.estado === 'FINALIZADO' ? '🔴 FINALIZADO' : '🟡 PENDIENTE'}
                  </Text>
                </View>
                <View style={styles.inventarioDetalles}>
                  <Text style={styles.inventarioTipo}>📋 {inv.tipo || 'PARCIAL'}</Text>
                  {esDrog ? (
                    <Text style={styles.inventarioTipo}>
                      📍 Ubicación: {obtenerNombreUbicacionDrogueria(inv.idubicacion)}
                    </Text>
                  ) : (
                    <Text style={styles.inventarioTipo}>
                      🏬 Almacén: {inv.idtipoalmacen ? almacenesMap[String(inv.idtipoalmacen)] || `Almacén ${inv.idtipoalmacen}` : '*'}
                    </Text>
                  )}
                  {inv.fecha_inicio && <Text style={styles.inventarioFecha}>📅 Inicio: {new Date(inv.fecha_inicio).toLocaleString()}</Text>}
                  <Text style={styles.inventarioTipo}>🔁 Conteo {conteoActual}</Text>
                  {esSucursalActual && <Text style={styles.inventarioActualTag}>⭐ Sucursal actual</Text>}
                  {inv.estado === 'INICIADO' && esSucursalActual && <Text style={styles.inventarioClickTag}>👆 Toca para ingresar</Text>}
                </View>

                {esDrog && (
                  <View style={styles.cardActionsContainer}>
                    <TouchableOpacity style={styles.exportCardBtn} onPress={() => handleExportarExcel(inv)} disabled={isExportingThis}>
                      {isExportingThis ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.exportCardBtnText}>📊 Exportar Excel</Text>}
                    </TouchableOpacity>
                  </View>
                )}
                {!esDrog && (
                  <View style={styles.cardActionsContainer}>
                    <TouchableOpacity style={[styles.exportCardBtn, { backgroundColor: '#2980b9' }]} onPress={() => handleExportarExcelFormato(inv)} disabled={isExportingThis}>
                      {isExportingThis ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.exportCardBtnText}>📑 Formato Oficial</Text>}
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.exportCardBtn, { backgroundColor: '#e67e22', marginLeft: 8 }]} onPress={() => exportToExcel(inv)} disabled={isExportingThis}>
                      {isExportingThis ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.exportCardBtnText}>📊 Exportar Excel</Text>}
                    </TouchableOpacity>
                  </View>
                )}
                {inv.estado === 'FINALIZADO' && isAdmin && conteoActual < 3 && (
                  <View style={styles.cardActionsContainer}>
                    <TouchableOpacity style={[styles.exportCardBtn, { backgroundColor: '#f39c12' }]} onPress={() => handleReabrirInventario(inv)} disabled={isReabriendoThis}>
                      {isReabriendoThis ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.exportCardBtnText}>🔁 Reabrir para Conteo {conteoActual + 1}</Text>}
                    </TouchableOpacity>
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {isAdmin && (
        <TouchableOpacity style={styles.adminButton} onPress={crearNuevoInventario}>
          <Text style={styles.adminButtonText}>🚀 CREAR NUEVO INVENTARIO</Text>
        </TouchableOpacity>
      )}

      {/* 🆕 RENDERIZADO DE TODAS LAS TARJETAS DE LA SUCURSAL */}
      {inventariosDeLaSucursal.length > 0 ? (
        inventariosDeLaSucursal.map((inv, index) => {
          const esDrogCard =
            esSucursalDrogueria(inv?.idsucursal_inventario, inv?.nombre_sucursal_inventario) ||
            (inv?.idubicacion != null && !inv?.idtipoalmacen);
          return (
            <TouchableOpacity key={index} style={styles.card} onPress={() => entrarAlInventario(inv)}>
              <Text style={styles.cardTitle}>📦 Inventario en tu sucursal</Text>
              {esDrogCard ? (
                <Text style={styles.cardInfo}>📍 Ubicación: {obtenerNombreUbicacionDrogueria(inv.idubicacion)}</Text>
              ) : (
                <Text style={styles.cardInfo}>🏬 Almacén: {almacenesMap[String(inv.idtipoalmacen)] || `Almacén ${inv.idtipoalmacen}`}</Text>
              )}
              <Text style={styles.cardInfo}>📋 Tipo: {inv.tipo || 'PARCIAL'}</Text>
              <Text style={styles.cardInfo}>🔁 Conteo: {Number(inv.conteo_actual || 1)}</Text>
              <Text style={styles.cardInfo}>📅 Inicio: {new Date(inv.fecha_inicio).toLocaleString()}</Text>
              <Text style={styles.cardInfo}>🏢 Sucursal: {inv.nombre_sucursal_inventario || 'N/A'}</Text>
              <Text style={styles.cardStatus}>🟢 Estado: {inv.estado}</Text>

              <TouchableOpacity style={styles.connectButton} onPress={() => entrarAlInventario(inv)}>
                <Text style={styles.connectButtonText}>
                  {isAdmin ? '🔗 Conectarse (Admin)' : '🔗 Conectarse al Inventario'}
                </Text>
              </TouchableOpacity>
            </TouchableOpacity>
          );
        })
      ) : (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyIcon}>📭</Text>
          <Text style={styles.emptyTitle}>No hay inventario activo en tu sucursal</Text>
          <Text style={styles.emptyText}>
            {isAdmin ? 'Presione "CREAR NUEVO INVENTARIO" para iniciar uno.' : 'Espere a que el administrador inicie un inventario.'}
          </Text>
        </View>
      )}

      <TouchableOpacity style={styles.logoutButton} onPress={() => {
        Alert.alert('Cerrar Sesión', '¿Está seguro de que desea cerrar sesión?', [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Sí, salir', style: 'destructive', onPress: async () => {
            await AsyncStorage.removeItem('@auth_credentials');
            navigation.replace('Login');
          }},
        ]);
      }}>
        <Text style={styles.logoutText}>🚪 Cerrar Sesión</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5' },
  scrollContent: { padding: 20, paddingBottom: 40 },
  centerContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingText: { marginTop: 10, fontSize: 16, color: '#7f8c8d' },
  title: { fontSize: 24, fontWeight: 'bold', textAlign: 'center', marginBottom: 10, color: '#2c3e50' },
  subtitle: { fontSize: 14, textAlign: 'center', marginBottom: 5, color: '#7f8c8d' },
  inventariosContainer: { backgroundColor: '#fff', padding: 12, borderRadius: 10, marginBottom: 15, elevation: 2, borderWidth: 1, borderColor: '#3498db' },
  inventariosTitle: { fontSize: 14, fontWeight: 'bold', color: '#2c3e50', marginBottom: 10, textAlign: 'center' },
  inventarioItem: { backgroundColor: '#f8f9fa', padding: 10, borderRadius: 8, marginBottom: 8, borderLeftWidth: 4, borderLeftColor: '#3498db' },
  inventarioItemActual: { backgroundColor: '#e8f4fd', borderLeftColor: '#27ae60' },
  inventarioHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  inventarioNombre: { fontSize: 13, fontWeight: 'bold', color: '#2c3e50' },
  inventarioEstado: { fontSize: 10, fontWeight: 'bold', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' },
  inventarioDetalles: { flexDirection: 'row', alignItems: 'center', marginTop: 4, gap: 10, flexWrap: 'wrap' },
  inventarioTipo: { fontSize: 11, color: '#7f8c8d' },
  inventarioFecha: { fontSize: 10, color: '#95a5a6' },
  inventarioActualTag: { fontSize: 9, color: '#27ae60', fontWeight: 'bold', backgroundColor: '#e8f8f0', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  inventarioClickTag: { fontSize: 9, color: '#3498db', fontWeight: 'bold', backgroundColor: '#e8f4fd', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  adminButton: { backgroundColor: '#27ae60', padding: 15, borderRadius: 10, alignItems: 'center', marginBottom: 15 },
  adminButtonText: { color: '#fff', fontWeight: 'bold', fontSize: 16 },
  card: { backgroundColor: '#fff', padding: 20, borderRadius: 10, elevation: 2, marginBottom: 15 },
  cardTitle: { fontSize: 18, fontWeight: 'bold', color: '#2c3e50', marginBottom: 10 },
  cardInfo: { fontSize: 14, color: '#7f8c8d', marginTop: 5 },
  cardStatus: { fontSize: 14, fontWeight: 'bold', color: '#27ae60', marginTop: 10 },
  sucursalMatch: { marginTop: 10, padding: 8, borderRadius: 5, alignItems: 'center' },
  sucursalMatchOk: { backgroundColor: '#d4edda' },
  sucursalMatchError: { backgroundColor: '#f8d7da' },
  sucursalMatchText: { fontSize: 13, fontWeight: 'bold' },
  connectButton: { marginTop: 15, backgroundColor: '#3498db', padding: 15, borderRadius: 8, alignItems: 'center' },
  connectButtonDisabled: { backgroundColor: '#95a5a6' },
  connectButtonText: { color: '#fff', fontWeight: 'bold', fontSize: 16 },
  emptyContainer: { justifyContent: 'center', alignItems: 'center', paddingVertical: 30 },
  emptyIcon: { fontSize: 64, marginBottom: 10 },
  emptyTitle: { fontSize: 18, fontWeight: 'bold', color: '#2c3e50' },
  emptyText: { fontSize: 14, color: '#7f8c8d', textAlign: 'center' },
  logoutButton: { marginTop: 20, padding: 15, borderRadius: 10, alignItems: 'center' },
  logoutText: { color: '#e74c3c', fontWeight: 'bold', fontSize: 16 },
  estadoBadgeVerde: { backgroundColor: '#27ae60', color: '#fff' },
  estadoBadgeRojo: { backgroundColor: '#e74c3c', color: '#fff' },
  estadoBadgeAmarillo: { backgroundColor: '#f39c12', color: '#fff' },
  cardActionsContainer: { marginTop: 8, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' },
  exportCardBtn: { backgroundColor: '#27ae60', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 6, alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', elevation: 2 },
  exportCardBtnGrande: { backgroundColor: '#27ae60', marginTop: 10, padding: 12, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  exportCardBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 12 },
  btnRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
});