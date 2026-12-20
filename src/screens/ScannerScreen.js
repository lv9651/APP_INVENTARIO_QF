import { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import {
  getProductByBarcode,
  validarPuedeEscanear,
  obtenerInfoProductoGeneral,
  obtenerLotesGeneral,
  obtenerLotesProductoGeneral,
} from '../services/api';

const SUCURSAL_QF_ALMACEN = 22;
const SUCURSAL_ALMACEN_ORVIT = 67;
const SUCURSAL_QF_CENTRAL = 18;
const ALMACEN_PRODUCTO_TERMINADO = 131;

export default function ScannerScreen({
  onScan,
  onClose,
  navigation,
  user,
  idaperturainventario,
  inventarioActivo: inventarioActivoParam,
  conteoActual = 1,
}) {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [loading, setLoading] = useState(false);
  const [inventarioActivo, setInventarioActivo] = useState(true);

  // 👇 almacenes permitidos según el inventario activo
  const almacenesDelInventario = String(inventarioActivoParam?.idtipoalmacen || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const calcularSucursalDestino = (user, productOrigenId, productOrigenNombre) => {
    const userBranchId = user?.sucursalId;
    const userBranchName = user?.sucursalNombre || '';

    if (userBranchId === SUCURSAL_QF_ALMACEN || userBranchId === SUCURSAL_ALMACEN_ORVIT) {
      if (
        productOrigenId === SUCURSAL_QF_CENTRAL ||
        (productOrigenNombre && productOrigenNombre.toLowerCase().includes('qf central'))
      ) {
        return { idsucursal_destino: SUCURSAL_ALMACEN_ORVIT, sucursal_destino: 'ALMACEN ORVIT' };
      } else {
        return { idsucursal_destino: productOrigenId, sucursal_destino: productOrigenNombre };
      }
    } else {
      return { idsucursal_destino: userBranchId, sucursal_destino: userBranchName };
    }
  };

  useEffect(() => {
    const verificarEstado = async () => {
      const sucursalUser = String(user?.sucursalId || user?.idsucursal || '').trim();
      const sucursalInv = String(inventarioActivoParam?.idsucursal_inventario || '').trim();

      if (sucursalInv && sucursalUser && sucursalUser !== sucursalInv) {
        setInventarioActivo(false);

        const esAdmin =
          user?.role === 'ADMINISTRADOR' || user?.role?.toUpperCase().includes('ADMIN');

        Alert.alert(
          '⛔ Sucursal Incorrecta',
          `Estás intentando escanear en un inventario de otra sucursal.\n\n` +
            `🏢 Tu sucursal: ${user?.sucursalNombre || sucursalUser}\n` +
            `🏬 Sucursal del inventario: ${
              inventarioActivoParam?.nombre_sucursal_inventario || sucursalInv
            }\n\n` +
            `${
              esAdmin
                ? 'Como Administrador, puedes ver este inventario, pero para escanear debes cambiar de sucursal.'
                : 'Debes iniciar sesión con la sucursal correcta para escanear.'
            }`,
          [{ text: 'OK', onPress: onClose }]
        );
        return;
      }

      try {
        const idSucursal = user?.sucursalId || user?.idsucursal || null;
        // 👇 NUEVO: pasar idtipoalmacen del inventario activo
        const idTipoAlmacen = inventarioActivoParam?.idtipoalmacen || null;
        const validacion = await validarPuedeEscanear(idSucursal, idTipoAlmacen);
        if (!validacion.permitido) {
          setInventarioActivo(false);
          Alert.alert('⛔ Inventario no disponible', validacion.mensaje, [
            { text: 'OK', onPress: onClose },
          ]);
        }
      } catch (error) {
        console.error('Error al verificar estado:', error);
      }
    };
    verificarEstado();
  }, [user, inventarioActivoParam]);

  if (!permission) {
    return (
      <View style={styles.container}>
        <Text style={styles.text}>Solicitando permiso...</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.container}>
        <Text style={styles.text}>🔒 Se necesita permiso de cámara</Text>
        <TouchableOpacity style={styles.button} onPress={requestPermission}>
          <Text style={styles.buttonText}>📷 Dar permiso</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.buttonCancel} onPress={onClose}>
          <Text style={styles.buttonText}>❌ Cancelar</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const handleScan = async (result) => {
    const sucursalUser = String(user?.sucursalId || user?.idsucursal || '').trim();
    const sucursalInv = String(inventarioActivoParam?.idsucursal_inventario || '').trim();

    if (sucursalInv && sucursalUser && sucursalUser !== sucursalInv) {
      Alert.alert(
        '⛔ Acción bloqueada',
        'No puedes escanear productos porque no estás logueado en la sucursal de este inventario.'
      );
      return;
    }

    if (!inventarioActivo) {
      Alert.alert('⛔ Inventario no disponible', 'El inventario no está activo para escanear.', [
        { text: 'OK', onPress: onClose },
      ]);
      return;
    }

    if (scanned || loading) return;
    setScanned(true);
    setLoading(true);

    const barcode = result.data;

    try {
      const idAlmacenStr = String(inventarioActivoParam?.idtipoalmacen || '').trim();
      const esPT = idAlmacenStr === String(ALMACEN_PRODUCTO_TERMINADO);

      let productFromCatalog = null;

      if (esPT) {
        console.log('🔍 [Scanner] Usando API General PT para:', barcode);

        const sucursalId = user?.sucursalId || 0;
        const res = await obtenerInfoProductoGeneral(barcode, 0, sucursalId);

        if (res) {
          productFromCatalog = {
            ...res,
            codigobarra: res.codigoBarras,
            idProducto: res.idproducto,
            descripcion: res.descripcion,
            numLote: res.numeroLote || '',
            fechaRecepcion: res.fecharecepcion,
            fechaValidez: res.fechavalidez,
            fechaFabricacion: res.fechafabricacion || '1900-01-01T00:00:00',
          };
        }
      } else {
        console.log('🔍 [Scanner] Usando API general antigua para:', barcode);
        const res = await getProductByBarcode(barcode);
        productFromCatalog = res;
      }

      // 👇 NUEVO: si es PT y no se encontró el producto por código de barras,
      //    navegamos igual a EditProduct con productoData vacío para que el usuario
      //    pueda ingresar el ID de producto.
      if (
        esPT &&
        (!productFromCatalog ||
          (!productFromCatalog.codigobarra && !productFromCatalog.codigoBarras))
      ) {
        onClose();

        const conteoParaEditar = Number(
          inventarioActivoParam?.conteo_actual ?? conteoActual ?? 1
        );

        navigation.navigate('EditProduct', {
          barcode: barcode,
          isNew: true,
          user: user,
          esObligatorio: true,
          fromScanner: true,
          idaperturainventario: idaperturainventario,
          idtipoalmacen: inventarioActivoParam?.idtipoalmacen || null,
          inventarioActivo: inventarioActivoParam,
          conteoActual: conteoParaEditar,
          productoData: {
            codigobarra: barcode,
            // sin descripcion ni idProducto → EditProduct muestra el card para ingresar ID
          },
        });
        return;
      }

      if (
        !productFromCatalog ||
        (!productFromCatalog.codigobarra && !productFromCatalog.codigoBarras)
      ) {
        Alert.alert(
          '❌ Producto no encontrado',
          `El código ${barcode} no está registrado en el catálogo.`
        );
        setScanned(false);
        setLoading(false);
        return;
      }

      if (!productFromCatalog.codigobarra && productFromCatalog.codigoBarras) {
        productFromCatalog.codigobarra = productFromCatalog.codigoBarras;
      }

      // =====================================================
      // 👇 VALIDAR QUE EL PRODUCTO PERTENEZCA AL ALMACÉN DEL INVENTARIO
      // =====================================================
      if (almacenesDelInventario.length > 0) {
        try {
          const idsAlmacenesStr = almacenesDelInventario.join(',');

          const lotesRes = esPT
            ? await obtenerLotesProductoGeneral(barcode, 0, user?.sucursalId || 0)
            : await obtenerLotesGeneral(barcode, user?.sucursalId || 0, idsAlmacenesStr);

          console.log('🔍 [Scanner] lotesRes:', JSON.stringify(lotesRes));

          const lotesFiltrados = Array.isArray(lotesRes?.data) ? lotesRes.data : [];

          if (lotesFiltrados.length === 0) {
            Alert.alert(
              '⛔ Producto de otro almacén',
              `El producto ${barcode} no tiene lotes en el/los almacén(es): ${almacenesDelInventario.join(
                ', '
              )}.\n\n` + `Solo puedes escanear productos del almacén(es) del inventario activo.`
            );
            setScanned(false);
            setLoading(false);
            return;
          }

          // 👇 VALIDAR idalmacen para PT y NO-PT
          const idAlmacenProducto = String(
            lotesFiltrados[0]?.idalmacen ??
              lotesFiltrados[0]?.idAlmacen ??
              lotesFiltrados[0]?.idtipoalmacen ??
              ''
          ).trim();

          console.log('🔍 [Scanner] idAlmacenProducto:', idAlmacenProducto);

          if (idAlmacenProducto && !almacenesDelInventario.includes(idAlmacenProducto)) {
            Alert.alert(
              '⛔ Producto de otro almacén',
              `El producto ${barcode} pertenece al almacén ${idAlmacenProducto}, pero el inventario activo solo permite: ${almacenesDelInventario.join(
                ', '
              )}.`
            );
            setScanned(false);
            setLoading(false);
            return;
          }
        } catch (e) {
          console.warn('⚠️ No se pudo validar el almacén del producto:', e);
        }
      }

      const productOrigenId = productFromCatalog.idsucursal || null;
      const productOrigenNombre = productFromCatalog.nombresucursal || '';
      const destino = calcularSucursalDestino(user, productOrigenId, productOrigenNombre);

      onClose();

      const conteoParaEditar = Number(
        inventarioActivoParam?.conteo_actual ?? conteoActual ?? 1
      );

      navigation.navigate('EditProduct', {
        barcode: barcode,
        isNew: true,
        user: user,
        esObligatorio: true,
        fromScanner: true,
        idaperturainventario: idaperturainventario,
        idtipoalmacen: inventarioActivoParam?.idtipoalmacen || null,
        inventarioActivo: inventarioActivoParam,
        conteoActual: conteoParaEditar,
        productoData: {
          ...productFromCatalog,
          idsucursal_destino: destino.idsucursal_destino,
          sucursal_destino: destino.sucursal_destino,
        },
      });
    } catch (error) {
      console.error('❌ Error:', error);
      Alert.alert('Error', 'Error al procesar el producto');
      setScanned(false);
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <CameraView
        style={styles.camera}
        facing="back"
        onBarcodeScanned={handleScan}
        barcodeScannerSettings={{
          barcodeTypes: ['qr', 'ean13', 'ean8', 'code128', 'code39'],
        }}
      />
      <View style={styles.overlay}>
        <View style={styles.scanArea} />
        <Text style={styles.scanText}>Enfoca el código de barras</Text>
        <TouchableOpacity style={styles.closeButton} onPress={onClose}>
          <Text style={styles.closeText}>Cerrar Escáner</Text>
        </TouchableOpacity>
      </View>
      {loading && (
        <View style={styles.loadingOverlay}>
          <Text style={styles.loadingText}>Procesando...</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  camera: { flex: 1 },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    paddingBottom: 50,
  },
  scanArea: {
    width: 280,
    height: 280,
    borderWidth: 2,
    borderColor: '#4CAF50',
    borderRadius: 10,
    backgroundColor: 'transparent',
  },
  scanText: {
    color: '#fff',
    fontSize: 16,
    marginTop: 20,
    backgroundColor: 'rgba(0,0,0,0.7)',
    paddingHorizontal: 15,
    paddingVertical: 5,
    borderRadius: 20,
  },
  closeButton: {
    backgroundColor: 'rgba(0,0,0,0.7)',
    padding: 15,
    borderRadius: 10,
    marginTop: 30,
  },
  closeText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  button: { backgroundColor: '#3498db', padding: 15, borderRadius: 10, margin: 10 },
  buttonCancel: { backgroundColor: '#e74c3c', padding: 15, borderRadius: 10, margin: 10 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  text: { fontSize: 18, textAlign: 'center', marginTop: 50 },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: { color: '#fff', fontSize: 18 },
});