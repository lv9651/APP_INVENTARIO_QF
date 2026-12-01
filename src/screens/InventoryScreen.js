  import React, { useState, useEffect } from 'react';
  import { View, Text, FlatList, TouchableOpacity, StyleSheet, Alert, Modal } from 'react-native';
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
    listarAlmacenes
  } from '../services/api';
  import { useFocusEffect } from '@react-navigation/native';

  // 🆕 Constantes de la casuística
  const ID_SUCURSAL_CENTRAL = '18';
  const ID_ALMACEN_LAB_CENTRAL = '100';

  export default function InventoryScreen({ navigation, route }) {
    const [items, setItems] = useState([]);
    const [showScanner, setShowScanner] = useState(false);
    const [sessionId] = useState(`INV-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`);
    const [isLoading, setIsLoading] = useState(true);
    
    // ESTADOS PARA CONTROL DE INVENTARIO
    const [tipoInventario, setTipoInventario] = useState('PARCIAL');
    const [inventarioEstado, setInventarioEstado] = useState('PENDIENTE');
    const [fechaInicioInventario, setFechaInicioInventario] = useState(null);
    const [fechaFinInventario, setFechaFinInventario] = useState(null);
    const [loadingAccion, setLoadingAccion] = useState(false);
    
    // ESTADOS PARA ALMACÉN
    const [almacenes, setAlmacenes] = useState([]);
    const [almacenSeleccionado, setAlmacenSeleccionado] = useState(null);
    const [cargandoAlmacenes, setCargandoAlmacenes] = useState(false);
    const [modalAlmacenVisible, setModalAlmacenVisible] = useState(false);
    
    // Para expandir/colapsar lotes por producto
    const [productosExpandidos, setProductosExpandidos] = useState({});
    const [adminPanelExpanded, setAdminPanelExpanded] = useState(true);
    
    const user = route.params?.user;
    const inventarioActivoRaw = route.params?.inventarioActivo;
    // Si viene como array, tomamos el primer elemento
    const inventarioActivo = Array.isArray(inventarioActivoRaw) 
      ? inventarioActivoRaw[0] 
      : inventarioActivoRaw;
    
    console.log('🏬 inventarioActivo FINAL:', JSON.stringify(inventarioActivo, null, 2));
    console.log('🏬 idtipoalmacen:', inventarioActivo?.idtipoalmacen);
    console.log('👤 USER recibido:', JSON.stringify(user, null, 2));

    const sucursalInventario = inventarioActivo?.nombre_sucursal_inventario || '';

    // 🆕 idSucursalInventario con respaldo en user (inventarioActivo puede venir undefined)
    const idSucursalInventario =
      inventarioActivo?.idsucursal_inventario ??
      user?.idsucursal ??
      user?.sucursalId ??
      '';

    console.log('🏬 idSucursalInventario usado:', idSucursalInventario);

    const crearNuevo = route.params?.crearNuevo || false;
    
    // Verificar si es ADMINISTRADOR por el ROLE
    const isAdmin = user?.role === 'ADMINISTRADOR';
    const insets = useSafeAreaInsets();
    
    // ✅ Si es admin, vista por defecto "todos". Si no, "mis".
    const [viewMode, setViewMode] = useState(isAdmin ? 'todos' : 'mis');

    // 🆕 CASUÍSTICA: sucursal 18 (Central) → solo LAB CENTRAL (ID 100)
    const esSucursalCentral = String(idSucursalInventario) === ID_SUCURSAL_CENTRAL;

    // Helper para saber si un almacén está habilitado
    const estaHabilitado = (alm) => {
      if (!alm) return false;
      // Tolerante a mayúsculas/minúsculas
      const valor = alm.Habilitado ?? alm.habilitado;
      return valor === 1 || valor === true || valor === '1' || valor === 'true';
    };

    // ============================================
    // CARGAR ESTADO DEL INVENTARIO
    // ============================================
    const cargarEstadoInventario = () => {
      if (inventarioActivo) {
        setInventarioEstado(inventarioActivo.estado || 'INICIADO');
        setTipoInventario(inventarioActivo.tipo || 'PARCIAL');
        if (inventarioActivo.fecha_inicio) {
          setFechaInicioInventario(inventarioActivo.fecha_inicio);
        }
        if (inventarioActivo.fecha_fin) {
          setFechaFinInventario(inventarioActivo.fecha_fin);
        }
      } else if (crearNuevo) {
        setInventarioEstado('PENDIENTE');
        setTipoInventario('PARCIAL');
      }
    };

    useEffect(() => {
      cargarEstadoInventario();
    }, []);

    // ============================================
    // CARGAR ALMACENES (SOLO ADMIN)
    // ============================================
    useEffect(() => {
      const cargarAlmacenes = async () => {
        if (!isAdmin) return;
        setCargandoAlmacenes(true);
        try {
          const data = await listarAlmacenes();
          const lista = data || [];

          console.log('🏬 Almacenes obtenidos:', lista);
          console.log('🏬 idSucursalInventario usado:', idSucursalInventario);
          console.log('🏬 IDs recibidos:', lista.map(a => a.idAlmacen));

          if (String(idSucursalInventario) === ID_SUCURSAL_CENTRAL) {
            // 🆕 CASUÍSTICA: sucursal 18 → SOLO LAB CENTRAL (ID 100), ya seleccionado y bloqueado
            const labCentral = lista.find(a => String(a.idAlmacen) === ID_ALMACEN_LAB_CENTRAL);

            if (labCentral) {
              console.log('✅ LAB CENTRAL encontrado:', labCentral);
              setAlmacenes([labCentral]);          // solo ese almacén
              setAlmacenSeleccionado(labCentral);  // ya queda seleccionado por defecto
            } else {
              console.warn(
                '⚠️ No se encontró LAB CENTRAL (ID 100). IDs recibidos:',
                lista.map(a => a.idAlmacen)
              );
              // Fallback: no dejar seleccionado nada y avisar (no mostrar otros almacenes)
              setAlmacenes([]);
              setAlmacenSeleccionado(null);
              Alert.alert(
                '⚠️ Almacén LAB CENTRAL no disponible',
                'La sucursal Central requiere el almacén LAB CENTRAL (ID 100), ' +
                'pero el servidor no lo devolvió.\n\n' +
                'Almacenes recibidos: ' +
                (lista.length > 0
                  ? lista.map(a => `${a.idAlmacen} - ${a.descripcion}`).join(', ')
                  : '(ninguno)')
              );
            }
          } else {
            // 🆕 Otras sucursales: LAB CENTRAL NO debe aparecer
            const listaSinLabCentral = lista.filter(
              a => String(a.idAlmacen) !== ID_ALMACEN_LAB_CENTRAL
            );
            setAlmacenes(listaSinLabCentral);

            const primerHabilitado = listaSinLabCentral.find(a => estaHabilitado(a));
            if (primerHabilitado) {
              setAlmacenSeleccionado(primerHabilitado);
            } else if (listaSinLabCentral.length > 0) {
              setAlmacenSeleccionado(listaSinLabCentral[0]);
            } else {
              setAlmacenSeleccionado(null);
            }
          }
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
        if (user) {
          loadProducts();
        }
      }, [viewMode, user])
    );

    // ==========================================
    // CARGAR Y AGRUPAR PRODUCTOS POR CÓDIGO DE BARRAS
    // ==========================================
    const loadProducts = async () => {
      setIsLoading(true);
      try {
        let productos;
        const esAdmin = user?.role === 'ADMINISTRADOR';

        const idaperturainventario = inventarioActivo?.idaperturainventario || inventarioActivo?.id || null;
        
        console.log('📦 Cargando productos - Admin:', esAdmin);
        console.log('📦 viewMode:', viewMode);
        console.log('📦 idaperturainventario:', idaperturainventario);
        
        if (viewMode === 'mis') {
          productos = await getTomaInventario(user?.id);
          console.log('Mis productos:', productos?.length || 0);
        } else if (esAdmin) {
          const todos = await getTomaInventario();
          console.log('Todos los productos (sin filtrar):', todos?.length || 0);
          
          console.log('🔍 [DEBUG] idaperturainventario de cada registro:', 
            todos?.map(t => ({
              codigo: t.codigoBarra,
              idApertura: t.idaperturainventario,
              tipoDeDato: typeof t.idaperturainventario
            }))
          );
          console.log('🔍 [DEBUG] idaperturainventario buscado:', 
            idaperturainventario, 
            'tipo:', 
            typeof idaperturainventario
          );
          
          if (idaperturainventario) {
            const filtrados = todos.filter(prod => 
              String(prod.idaperturainventario) === String(idaperturainventario)
            );
            console.log('📦 Productos filtrados por idaperturainventario:', filtrados?.length || 0);
            
            if (filtrados.length === 0) {
              console.log('⚠️ Filtro sin resultados → mostrando TODOS los productos');
              productos = todos;
            } else {
              productos = filtrados;
            }
          } else {
            productos = todos;
            console.log('📦 Mostrando TODOS los productos (sin filtro)');
          }
        }

        if (!productos || productos.length === 0) {
          setItems([]);
          return;
        }

        const gruposMap = new Map();

        productos.forEach(prod => {
          const codigo = prod.codigoBarra || prod.codigobarra || '';
          if (!codigo) return;

          const cantNueva = parseFloat(prod.cant_Nueva) || 0;
          const numLote = prod.numLote || 'N/A';
          const ubicacion = prod.ubicacion || '-';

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
              lotes: [],
              ubicaciones: [],
            });
          }

          const grupo = gruposMap.get(codigo);
          grupo.cantidad_nueva += cantNueva;

          const loteExistente = grupo.lotes.find(l => l.numLote === numLote);
          if (!loteExistente) {
            grupo.lotes.push({
              idTomaInventario: prod.idTomaInventario,
              numLote: numLote,
              cant_Nueva: cantNueva,
              ubicacion: ubicacion,
            });
          } else {
            loteExistente.cant_Nueva += cantNueva;
          }

          if (ubicacion && ubicacion !== '-' && !grupo.ubicaciones.includes(ubicacion)) {
            grupo.ubicaciones.push(ubicacion);
          }
        });

        const itemsList = Array.from(gruposMap.values()).map(grupo => ({
          ...grupo,
          ubicacion: grupo.ubicaciones.length > 0 ? grupo.ubicaciones.join(', ') : '-',
          lote: grupo.lotes.length === 1 ? grupo.lotes[0].numLote : `${grupo.lotes.length} lotes`,
        }));

        console.log(`📦 ${itemsList.length} productos agrupados (de ${productos.length} registros)`);
        setItems(itemsList);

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

    const toggleExpandir = (codigo) => {
      setProductosExpandidos(prev => ({
        ...prev,
        [codigo]: !prev[codigo]
      }));
    };

    // ============================================
    // FUNCIONES PARA ADMINISTRADOR
    // ============================================
    
    const handleCambiarTipo = (tipo) => {
      if (inventarioEstado === 'INICIADO') {
        Alert.alert('Inventario en curso', 'No se puede cambiar el tipo porque el inventario ya fue iniciado.');
        return;
      }
      setTipoInventario(tipo);
    };

    const handleIniciarInventario = () => {
      if (!tipoInventario) {
        Alert.alert('Error', 'Seleccione un tipo de inventario');
        return;
      }

      if (!almacenSeleccionado) {
        Alert.alert('Error', 'Seleccione un almacén');
        return;
      }

      // 🆕 Validación: sucursal 18 → SOLO LAB CENTRAL (ID 100)
      if (String(idSucursalInventario) === ID_SUCURSAL_CENTRAL && String(almacenSeleccionado.idAlmacen) !== ID_ALMACEN_LAB_CENTRAL) {
        Alert.alert(
          '❌ Error',
          'La sucursal Central solo permite el almacén LAB CENTRAL (ID 100).'
        );
        return;
      }

      // 🆕 Validación: otras sucursales NO pueden usar LAB CENTRAL
      if (String(idSucursalInventario) !== ID_SUCURSAL_CENTRAL && String(almacenSeleccionado.idAlmacen) === ID_ALMACEN_LAB_CENTRAL) {
        Alert.alert(
          '❌ Error',
          'El almacén LAB CENTRAL solo está disponible para la sucursal Central.'
        );
        return;
      }

      // Validar que el almacén no esté bloqueado
      if (!estaHabilitado(almacenSeleccionado)) {
        Alert.alert('🔒 Almacén bloqueado', 'El almacén seleccionado está temporalmente deshabilitado. Elija otro.');
        return;
      }
      
      Alert.alert(
        'Iniciar Inventario',
        `¿Está seguro de INICIAR el inventario ${tipoInventario === 'TOTAL' ? 'TOTAL' : 'PARCIAL'}?\n\n` +
        `🏢 Sucursal: ${user?.sucursalNombre || 'N/A'}\n` +
        `🏬 Almacén: ${almacenSeleccionado.descripcion || 'N/A'}\n\n` +
        `⚠️ Una vez iniciado, todos los usuarios podrán escanear productos.`,
        [
          { text: 'Cancelar', style: 'cancel' },
          { 
            text: 'Iniciar', 
            onPress: async () => {
              setLoadingAccion(true);
              try {
                const result = await iniciarInventario(
                  tipoInventario, 
                  String(user?.id), 
                  String(user?.sucursalId || ''),
                  almacenSeleccionado.idAlmacen
                );
                console.log('🏬 Almacén enviado:', almacenSeleccionado);
                if (result.success) {
                  setInventarioEstado('INICIADO');
                  setFechaInicioInventario(new Date().toLocaleString());
                  
                  // 👇 CREAR EL NUEVO inventarioActivo
                  const nuevoInventario = {
                    idaperturainventario: result.idaperturainventario || result.id || null,
                    estado: 'INICIADO',
                    tipo: tipoInventario,
                    idtipoalmacen: almacenSeleccionado.idAlmacen,
                    idsucursal_inventario: String(user?.sucursalId || user?.idsucursal || ''),
                    nombre_sucursal_inventario: user?.sucursalNombre || '',
                    fecha_inicio: new Date().toISOString(),
                  };
                  
                  console.log('🏬 Nuevo inventarioActivo:', nuevoInventario);
                  navigation.setParams({ inventarioActivo: nuevoInventario });
                  
                  Alert.alert('✅ Éxito', result.mensaje || `Inventario ${tipoInventario === 'TOTAL' ? 'TOTAL' : 'PARCIAL'} iniciado correctamente`);
                  loadProducts();
                } else {
                  Alert.alert('Error', result.message || 'No se pudo iniciar el inventario');
                }
              } catch (error) {
                console.error('Error:', error);
                Alert.alert('Error', 'No se pudo iniciar el inventario');
              } finally {
                setLoadingAccion(false);
              }
            }
          }
        ]
      );
    };

    const handleFinalizarInventario = () => {
      const totalUnits = items.reduce((sum, i) => sum + (i.cantidad_nueva || 0), 0);

      const idaperturainventario = inventarioActivo?.idaperturainventario || inventarioActivo?.id || null;
      
      if (!idaperturainventario) {
        Alert.alert('Error', 'No se pudo identificar el inventario');
        return;
      }
      
      Alert.alert(
        'Finalizar Inventario',
        `¿Está seguro de FINALIZAR el inventario?\n\n📋 Tipo: ${tipoInventario === 'TOTAL' ? 'INVENTARIO TOTAL' : 'INVENTARIO PARCIAL'}\n🏬 Almacén: ${almacenSeleccionado?.descripcion || 'N/A'}\n📦 Productos registrados: ${items.length}\n📊 Unidades totales: ${totalUnits}\n\n⚠️ Después de finalizar, NO se podrán agregar más productos.`,
        [
          { text: 'Cancelar', style: 'cancel' },
          { 
            text: 'Finalizar', 
            style: 'destructive',
            onPress: async () => {
              setLoadingAccion(true);
              try {
                console.log('🏁 Finalizando inventario ID:', idaperturainventario);
                
                const result = await finalizarInventario(
                  String(user?.id),
                  idaperturainventario
                );
                
                if (result && result.success) {
                  setInventarioEstado('FINALIZADO');
                  setFechaFinInventario(new Date().toLocaleString());
                  Alert.alert('✅ Éxito', result.mensaje || 'Inventario finalizado correctamente');
                  navigation.replace('SelectInventory', { user: user });
                } else {
                  Alert.alert('❌ Error', result?.mensaje || result?.message || 'No se pudo finalizar');
                }
              } catch (error) {
                console.error('Error:', error);
                Alert.alert('❌ Error', error?.message || 'Error al finalizar');
              } finally {
                setLoadingAccion(false);
              }
            }
          }
        ]
      );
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
      const existingIndex = items.findIndex(i => i.codigobarra === barcodeValue);
      
      if (existingIndex !== -1) {
        const newItems = [...items];
        newItems[existingIndex] = {
          ...newItems[existingIndex],
          cantidad_nueva: product.cant_Nueva || 0,
          fecha_edicion: new Date().toLocaleString()
        };
        setItems(newItems);
        Alert.alert('Éxito', `Cantidad actualizada a: ${product.cant_Nueva || 0}`);
      } else {
        const newItem = {
          idTomaInventario: product.idTomaInventario, 
          codigobarra: barcodeValue,
          name: product.descripcion,
          lote: product.numLote || 'N/A',
          cantidad_nueva: product.cant_Nueva || 0,
          fecha_edicion: new Date().toLocaleString(),
          usuario: user?.empleado || user?.name || user?.username || 'Usuario',
          nombresucursal: product.nombresucursal || user?.sucursalNombre || 'N/A',
          sucursal_destino: product.sucursal_destino || user?.sucursalId || 'N/A',
          ubicacion: product.ubicacion || 'N/A',
          idproducto: product.idProducto || 0,
          lotes: [{
            idTomaInventario: product.idTomaInventario,
            numLote: product.numLote || 'N/A',
            cant_Nueva: product.cant_Nueva || 0,
            ubicacion: product.ubicacion || '-'
          }],
          ubicaciones: product.ubicacion ? [product.ubicacion] : [],
        };
        setItems([...items, newItem]);
        Alert.alert('Éxito', 'Producto agregado');
      }
    };
    
    const deleteItem = async (item) => {
      const totalRegistros = item.lotes?.length || 1;
      
      Alert.alert(
        'Eliminar producto',
        `¿Desea eliminar "${item.name}"?\n\nSe eliminarán ${totalRegistros} registro(s) de lote.`,
        [
          { text: 'Cancelar', style: 'cancel' },
          { 
            text: 'Eliminar', 
            style: 'destructive',
            onPress: async () => {
              try {
                let exitoTotal = true;
                const errores = [];
                
                if (item.lotes && item.lotes.length > 0) {
                  for (const lote of item.lotes) {
                    if (lote.idTomaInventario) {
                      const result = await eliminarTomaInventario(lote.idTomaInventario);
                      if (!result.success) {
                        exitoTotal = false;
                        errores.push(`Lote ${lote.numLote}: ${result.message || 'Error'}`);
                      }
                    }
                  }
                } else if (item.idTomaInventario) {
                  const result = await eliminarTomaInventario(item.idTomaInventario);
                  if (!result.success) {
                    exitoTotal = false;
                    errores.push(result.message || 'Error');
                  }
                }

                if (exitoTotal) {
                  await loadProducts();
                  Alert.alert('✅ Éxito', 'Producto(s) eliminado(s) correctamente');
                } else {
                  Alert.alert('⚠️ Advertencia', 'Algunos registros no pudieron eliminarse:\n' + errores.join('\n'));
                  await loadProducts();
                }
              } catch (error) {
                console.error('Error al eliminar:', error);
                Alert.alert('❌ Error', 'Error al conectar con el servidor');
              }
            }
          }
        ]
      );
    };
const exportToExcel = async () => {
  try {
    // 1) Traer TODOS los registros crudos de la base de datos
    const todosRaw = await getTomaInventario(null);
    const idaperturainventario = inventarioActivo?.idaperturainventario || inventarioActivo?.id || null;

    const todos = idaperturainventario
      ? (todosRaw || []).filter(r => String(r.idaperturainventario) === String(idaperturainventario))
      : todosRaw || [];

    if (!todos || todos.length === 0) {
      Alert.alert('Error', 'No hay registros en la base de datos para exportar');
      return;
    }

    // 2) Agrupar por PRODUCTO (idproducto) y LOTE para obtener el total real
    const agrupadosMap = new Map();

    todos.forEach(r => {
      const idProd = String(r.idproducto || r.idProducto || '0').trim();
      const numLote = String(r.numLote || r.NumLote || 'N/A').trim();
      const key = `${idProd}__${numLote.toUpperCase()}`;

      const cant = parseFloat(r.cant_Nueva ?? r.cant_nueva ?? 0) || 0;
      const ubic = r.ubicacion && r.ubicacion !== '-' ? String(r.ubicacion).trim() : '';
      const codBarra = String(r.codigoBarra || r.CodigoBarra || r.codigobarra || '').trim();
      const usuario = r.EmpleadoRegistro || r.UsuarioRegistro || 'Usuario';

      if (!agrupadosMap.has(key)) {
        agrupadosMap.set(key, { 
          cantTotal: 0, 
          ubics: new Set(), 
          codigos: new Set(), 
          usuarios: new Set() 
        });
      }

      const ag = agrupadosMap.get(key);
      ag.cantTotal += cant;
      if (ubic) ag.ubics.add(ubic);
      if (codBarra) ag.codigos.add(codBarra);
      if (cant > 0) ag.usuarios.add(usuario);
    });

    // 3) Armar las filas para el Excel UNA POR UNA DESDE LA BASE DE DATOS
    const data = [];
    let contador = 1;

    // Ordenamos los datos crudos para que salgan agrupados en el Excel de forma bonita
    const todosOrdenados = [...todos].sort((a, b) => {
      const prodA = String(a.idproducto || '0');
      const prodB = String(b.idproducto || '0');
      if (prodA !== prodB) return prodA.localeCompare(prodB);
      return String(a.numLote || '').localeCompare(String(b.numLote || ''));
    });

    todosOrdenados.forEach(r => {
      const idProd = String(r.idproducto || r.idProducto || '0').trim();
      const numLote = String(r.numLote || r.NumLote || 'N/A').trim();
      const key = `${idProd}__${numLote.toUpperCase()}`;
      const ag = agrupadosMap.get(key) || { cantTotal: 0, ubics: new Set(), codigos: new Set(), usuarios: new Set() };

      const cantRegistrada = parseFloat(r.cant_Nueva ?? r.cant_nueva ?? 0) || 0;
      const ubicacion = r.ubicacion || r.Ubicacion || '-';
      const usuarioRegistro = r.EmpleadoRegistro || r.UsuarioRegistro || 'Usuario';
      
      data.push({
        '#': contador++,
        'idproducto': idProd,
        'Codigo_Barras': r.codigoBarra || r.CodigoBarra || r.codigobarra || '-',
        'Producto': r.descripcion || r.Descripcion || 'Sin descripción',
        'Lote': numLote,
        
        // Este es el dato de la fila individual
        'Cantidad_Registrada': cantRegistrada, 
        'Ubicacion': ubicacion,
        'Usuario_Registro': usuarioRegistro,
        
        // ✅ DATOS AGRUPADOS (El total se repite en cada fila del mismo producto/lote)
        'Total_Agrupado_Producto_Lote': ag.cantTotal,
        'Ubicaciones_Agrupadas': ag.ubics.size > 0 ? Array.from(ag.ubics).join(' / ') : '-',
  
        'Usuarios_Que_Aportaron': Array.from(ag.usuarios).join(' / '),
        
        'Fecha_Registro': r.FechaRegistro || r.fechaRegistro || '-',
        'Tipo_Inventario': tipoInventario || 'N/A',
        'Almacen': almacenSeleccionado?.descripcion || 'N/A',
      });
    });

    // 4) Crear el Excel
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Inventario');

    ws['!cols'] = [
      { wch: 5 },   // #
      { wch: 10 },  // idproducto
      { wch: 15 },  // Codigo_Barras
      { wch: 40 },  // Producto
      { wch: 12 },  // Lote
      { wch: 12 },  // Cantidad_Registrada
      { wch: 14 },  // Ubicacion
      { wch: 25 },  // Usuario_Registro
      { wch: 18 },  // Total_Agrupado_Producto_Lote
      { wch: 22 },  // Ubicaciones_Agrupadas

      { wch: 35 },  // Usuarios_Que_Aportaron
      { wch: 20 },  // Fecha_Registro
      { wch: 14 },  // Tipo_Inventario
      { wch: 20 },  // Almacen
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
  }
};

    const totalUnits = items.reduce((sum, i) => sum + (i.cantidad_nueva || 0), 0);

    if (isLoading) {
      return (
        <View style={styles.centerContainer}>
          <Text>Cargando productos...</Text>
        </View>
      );
    }

    if (showScanner) {
      console.log('🏬 [Inventory] Pasando a Scanner - inventarioActivo:', JSON.stringify(inventarioActivo, null, 2));
      console.log('🏬 [Inventory] idtipoalmacen a pasar:', inventarioActivo?.idtipoalmacen);
      return (
        <ScannerScreen 
          onScan={addItem} 
          onClose={() => setShowScanner(false)} 
          navigation={navigation} 
          user={user} 
          idaperturainventario={inventarioActivo?.idaperturainventario || null} 
          inventarioActivo={inventarioActivo}
        />
      );
    }

    return (
      <View style={styles.container}>
        {/* HEADER */}
        <View style={styles.header}>
          <View>
            <Text style={styles.userName}>👤 {user?.empleado || user?.name || user?.username || 'Usuario'}</Text>
            <Text style={styles.userRole}>📛 Rol: {user?.role || 'Sin rol'}</Text>
            {user?.sucursalNombre && (
              <Text style={styles.sucursalLogueado}>🏢 Sucursal: {user.sucursalNombre}</Text>
            )}
          </View>
          <TouchableOpacity onPress={() => navigation.replace('SelectInventory', { user })}>
            <Text style={styles.logoutText}>🚪 Salir</Text>
          </TouchableOpacity>
        </View>
        
        {/* LISTA AGRUPADA CON HEADER SCROLEABLE */}
        <FlatList
          data={items}
          keyExtractor={(item) => item.codigobarra}
          contentContainerStyle={{ paddingBottom: 15 }}
          showsVerticalScrollIndicator={true}
          keyboardShouldPersistTaps="handled"
          style={{ flex: 1 }}
          ListHeaderComponent={
            <>
              {/* PANEL DE CONTROL - SOLO PARA ADMINISTRADOR */}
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
                        <Text style={[
                          styles.compactBadgeText,
                          inventarioEstado === 'INICIADO' && styles.compactBadgeVerde,
                          inventarioEstado === 'FINALIZADO' && styles.compactBadgeRojo,
                          inventarioEstado === 'PENDIENTE' && styles.compactBadgeAmarillo
                        ]}>
                          {inventarioEstado === 'INICIADO' ? '🟢 INICIADO' :
                          inventarioEstado === 'FINALIZADO' ? '🔴 FINALIZADO' : '🟡 PENDIENTE'}
                        </Text>
                        <Text style={styles.compactDivider}>•</Text>
                        <Text style={styles.compactDetailText}>
                          {tipoInventario === 'TOTAL' ? '📦 TOTAL' : '📋 CICLICO'}
                        </Text>
                        <Text style={styles.compactDivider}>•</Text>
                        <Text style={[styles.compactDetailText, { flexShrink: 1 }]} numberOfLines={1}>
                          {almacenSeleccionado?.descripcion || 'Sin almacén'}
                        </Text>
                      </View>
                    )}
                  </TouchableOpacity>

                  {adminPanelExpanded && (
                    <>
                      <View style={styles.estadoBadge}>
                        <Text style={[
                          styles.estadoBadgeText,
                          inventarioEstado === 'INICIADO' && styles.estadoBadgeVerde,
                          inventarioEstado === 'FINALIZADO' && styles.estadoBadgeRojo,
                          inventarioEstado === 'PENDIENTE' && styles.estadoBadgeAmarillo
                        ]}>
                          {inventarioEstado === 'INICIADO' ? '🟢 INICIADO' : 
                          inventarioEstado === 'FINALIZADO' ? '🔴 FINALIZADO' : '🟡 PENDIENTE'}
                        </Text>
                      </View>
                      
                      <View style={styles.tipoSelector}>
                        <Text style={styles.tipoLabel}>Tipo de inventario:</Text>
                        <View style={styles.tipoButtons}>
                          <TouchableOpacity 
                            style={[
                              styles.tipoButton, 
                              tipoInventario === 'PARCIAL' && styles.tipoButtonActive,
                              inventarioEstado === 'INICIADO' && styles.tipoButtonDisabled
                            ]}
                            onPress={() => handleCambiarTipo('PARCIAL')}
                            disabled={inventarioEstado === 'INICIADO'}
                          >
                            <Text style={[styles.tipoButtonText, tipoInventario === 'PARCIAL' && styles.tipoButtonTextActive]}>
                              📋 CICLICO
                            </Text>
                          </TouchableOpacity>
                          
                          <TouchableOpacity 
                            style={[
                              styles.tipoButton, 
                              tipoInventario === 'TOTAL' && styles.tipoButtonActive,
                              inventarioEstado === 'INICIADO' && styles.tipoButtonDisabled
                            ]}
                            onPress={() => handleCambiarTipo('TOTAL')}
                            disabled={inventarioEstado === 'INICIADO'}
                          >
                            <Text style={[styles.tipoButtonText, tipoInventario === 'TOTAL' && styles.tipoButtonTextActive]}>
                              📦 TOTAL
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>

                      {/* Selector de Almacén */}
                      <View style={styles.tipoSelector}>
                        <Text style={styles.tipoLabel}>Tipo de almacén:</Text>
                        <TouchableOpacity
                          style={[
                            styles.almacenSelector,
                            (inventarioEstado === 'INICIADO' || esSucursalCentral) && styles.tipoButtonDisabled,
                          ]}
                          onPress={() => setModalAlmacenVisible(true)}
                          disabled={
                            inventarioEstado === 'INICIADO' ||
                            cargandoAlmacenes ||
                            almacenes.length === 0 ||
                            esSucursalCentral // 🆕 sucursal 18 → bloqueado
                          }
                        >
                          <Text style={styles.almacenSelectorText} numberOfLines={1}>
                            {cargandoAlmacenes
                              ? 'Cargando...'
                              : almacenSeleccionado
                                ? `${estaHabilitado(almacenSeleccionado) ? '🏬' : '🔒'} ${almacenSeleccionado.descripcion}${estaHabilitado(almacenSeleccionado) ? '' : ' (Bloqueado)'}`
                                : almacenes.length === 0
                                  ? 'No hay almacenes'
                                  : 'Seleccionar almacén'}
                          </Text>
                          {!esSucursalCentral && (
                            <Text style={styles.almacenSelectorIcon}>▼</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                      
                      <View style={styles.adminButtons}>
                        {(inventarioEstado === 'PENDIENTE' || inventarioEstado === 'FINALIZADO') && (
                          <TouchableOpacity 
                            style={styles.iniciarButton} 
                            onPress={handleIniciarInventario}
                            disabled={loadingAccion}
                          >
                            <Text style={styles.adminButtonText}>
                              {loadingAccion ? '⏳ Procesando...' : '🚀 INICIAR INVENTARIO'}
                            </Text>
                          </TouchableOpacity>
                        )}
                        
                        {inventarioEstado === 'INICIADO' && (
                          <TouchableOpacity 
                            style={styles.finalizarButton} 
                            onPress={handleFinalizarInventario}
                            disabled={loadingAccion}
                          >
                            <Text style={styles.adminButtonText}>
                              {loadingAccion ? '⏳ Procesando...' : '🏁 FINALIZAR INVENTARIO'}
                            </Text>
                          </TouchableOpacity>
                        )}
                        
                        {inventarioEstado === 'FINALIZADO' && (
                          <View style={styles.finalizadoMensajeContainer}>
                            <Text style={styles.finalizadoMensajeTexto}>
                              🔒 El inventario ya fue finalizado.
                            </Text>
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
              
              {/* Selector de vista - SOLO si el ROLE es ADMINISTRADOR */}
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
              
              {/* Mensaje para usuarios que no son ADMINISTRADOR */}
              {!isAdmin && (
                <View style={styles.infoBanner}>
                  <Text style={styles.infoText}>📱 Mostrando solo tus productos</Text>
                  {inventarioEstado !== 'INICIADO' && (
                    <Text style={styles.infoTextAdvertencia}>
                      {inventarioEstado === 'PENDIENTE' ? '⏳ Inventario no iniciado. Espere al administrador.' : '🔒 Inventario finalizado. Ya no se pueden agregar productos.'}
                    </Text>
                  )}
                </View>
              )}
              
              <View style={styles.statsRow}>
                <View style={styles.statBox}>
                  <Text style={styles.statNumber}>{items.length}</Text>
                  <Text style={styles.statLabel}>Productos</Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={styles.statNumber}>{totalUnits}</Text>
                  <Text style={styles.statLabel}>Unidades</Text>
                </View>
              </View>
            </>
          }
          renderItem={({ item }) => {
            const totalLotes = item.lotes?.length || 0;
            const mostrarTodos = productosExpandidos[item.codigobarra] === true;
            const lotesAMostrar = mostrarTodos || totalLotes <= 3
              ? item.lotes
              : item.lotes.slice(0, 3);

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
                      <View 
                        key={`${item.codigobarra}-${lote.numLote}-${idx}`} 
                        style={styles.loteRow}
                      >
                        <Text style={styles.loteRowText} numberOfLines={1}>
                          🔢 {lote.numLote}
                        </Text>
                        <Text style={styles.loteRowCant}>
                          ✨ {lote.cant_Nueva}
                        </Text>
                        <Text style={styles.loteRowUbic} numberOfLines={1}>
                          📍 {lote.ubicacion || '-'}
                        </Text>
                      </View>
                    ))}

                    {totalLotes > 3 && (
                      <TouchableOpacity 
                        style={styles.verMasButton}
                        onPress={() => toggleExpandir(item.codigobarra)}
                      >
                        <Text style={styles.verMasText}>
                          {mostrarTodos 
                            ? '▲ Ver menos' 
                            : `▼ Ver ${totalLotes - 3} lote(s) más`}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ) : (
                  <Text style={styles.lote}>🔢 Lote: {item.lote}</Text>
                )}

                <Text style={styles.usuario}>👤 Usuario: {item.usuario}</Text>
                <Text style={styles.quantityNew}>✨ Cantidad total: {item.cantidad_nueva}</Text>
                
                <View style={styles.row}>
                  <View style={styles.actionButtons}>
                    <TouchableOpacity 
                      style={styles.editProductButton}
                      onPress={() => {
                        navigation.navigate('EditProduct', { 
                          barcode: item.codigobarra,
                          ubicacion: item.ubicaciones?.[0] || '-',
                          isNew: false,
                          user: user,
                          idaperturainventario: item.idaperturainventario,
                          idtipoalmacen: inventarioActivo?.idtipoalmacen || null
                        });
                      }}
                    >
                      <Text style={styles.editText}>✏️ Editar</Text>
                    </TouchableOpacity>
                    
                    <TouchableOpacity 
                      style={styles.deleteButton}
                      onPress={() => deleteItem(item)}
                    >
                      <Text style={styles.deleteText}>🗑️ Eliminar</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            );
          }}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyTitle}>📭 Sin productos</Text>
              <Text style={styles.emptyText}>Presione "Escanear" para agregar productos</Text>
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

        {/* MODAL PARA SELECCIONAR ALMACÉN */}
        <Modal
          visible={modalAlmacenVisible}
          animationType="slide"
          transparent={true}
          onRequestClose={() => setModalAlmacenVisible(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>Seleccionar Almacén</Text>

              <FlatList
                data={almacenes}
                keyExtractor={(item) => item.idAlmacen.toString()}
                renderItem={({ item }) => {
                  const bloqueado = !estaHabilitado(item);
                  const seleccionado = almacenSeleccionado?.idAlmacen === item.idAlmacen;

                  return (
                    <TouchableOpacity
                      style={[
                        styles.almacenOption,
                        seleccionado && styles.almacenOptionSelected,
                        bloqueado && styles.almacenOptionBloqueado,
                      ]}
                      onPress={() => {
                        if (bloqueado) {
                          Alert.alert(
                            '🔒 Almacén bloqueado',
                            'Este almacén está temporalmente deshabilitado.'
                          );
                          return;
                        }
                        setAlmacenSeleccionado(item);
                        setModalAlmacenVisible(false);
                      }}
                    >
                      <Text
                        style={[
                          styles.almacenOptionText,
                          seleccionado && styles.almacenOptionTextSelected,
                          bloqueado && styles.almacenOptionTextBloqueado,
                        ]}
                      >
                        {bloqueado ? '🔒 ' : '🏬 '}
                        {item.descripcion}
                        {bloqueado ? ' (Bloqueado)' : ''}
                      </Text>
                    </TouchableOpacity>
                  );
                }}
                ListEmptyComponent={
                  <Text style={styles.modalEmptyText}>No hay almacenes disponibles</Text>
                }
              />

              <TouchableOpacity
                style={styles.modalCloseButton}
                onPress={() => setModalAlmacenVisible(false)}
              >
                <Text style={styles.modalCloseButtonText}>Cerrar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      </View>
    );
  }

  const styles = StyleSheet.create({
    container: { 
      flex: 1, 
      paddingTop: 40,
      backgroundColor: '#f5f5f5' 
    },
    centerContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center'
    },
    header: { 
      flexDirection: 'row', 
      justifyContent: 'space-between', 
      padding: 12, 
      backgroundColor: '#fff', 
      borderBottomWidth: 1, 
      borderColor: '#ddd' 
    },
    userName: { fontSize: 14, fontWeight: 'bold', color: '#2c3e50' },
    userRole: { fontSize: 12, color: '#7f8c8d', marginTop: 2 },
    sucursalLogueado: { fontSize: 12, color: '#3498db', marginTop: 2 },
    logoutText: { color: '#e74c3c', fontWeight: 'bold', fontSize: 12 },
    
    adminPanel: {
      backgroundColor: '#2c3e50',
      margin: 10,
      padding: 12,
      borderRadius: 10,
      elevation: 3,
    },
    adminHeaderTouchable: {
      paddingVertical: 2,
    },
    adminTitleRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 8,
    },
    adminTitle: {
      color: '#fff',
      fontWeight: 'bold',
      fontSize: 15,
    },
    collapseToggleBadge: {
      backgroundColor: '#1abc9c',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    collapseToggleText: {
      color: '#fff',
      fontSize: 11,
      fontWeight: 'bold',
    },
    adminCompactSummary: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-around',
      backgroundColor: '#34495e',
      paddingVertical: 6,
      paddingHorizontal: 8,
      borderRadius: 6,
      marginTop: 4,
    },
    compactBadgeText: {
      fontSize: 11,
      fontWeight: 'bold',
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 4,
      overflow: 'hidden',
    },
    compactBadgeVerde: {
      backgroundColor: '#27ae60',
      color: '#fff',
    },
    compactBadgeRojo: {
      backgroundColor: '#e74c3c',
      color: '#fff',
    },
    compactBadgeAmarillo: {
      backgroundColor: '#f39c12',
      color: '#fff',
    },
    compactDivider: {
      color: '#7f8c8d',
      fontSize: 12,
      marginHorizontal: 4,
    },
    compactDetailText: {
      color: '#ecf0f1',
      fontSize: 11,
      fontWeight: 'bold',
    },
    estadoBadge: {
      alignItems: 'center',
      marginBottom: 12,
    },
    estadoBadgeText: {
      fontSize: 12,
      fontWeight: 'bold',
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 20,
      overflow: 'hidden',
    },
    estadoBadgeVerde: {
      backgroundColor: '#27ae60',
      color: '#fff',
    },
    estadoBadgeRojo: {
      backgroundColor: '#e74c3c',
      color: '#fff',
    },
    estadoBadgeAmarillo: {
      backgroundColor: '#f39c12',
      color: '#fff',
    },
    tipoSelector: {
      backgroundColor: '#34495e',
      padding: 10,
      borderRadius: 8,
      marginBottom: 12,
    },
    tipoLabel: {
      color: '#fff',
      fontSize: 12,
      marginBottom: 8,
      fontWeight: 'bold',
    },
    tipoButtons: {
      flexDirection: 'row',
      gap: 10,
    },
    tipoButton: {
      flex: 1,
      paddingVertical: 10,
      alignItems: 'center',
      borderRadius: 6,
      backgroundColor: '#ecf0f1',
    },
    tipoButtonActive: {
      backgroundColor: '#3498db',
    },
    tipoButtonDisabled: {
      opacity: 0.5,
    },
    tipoButtonText: {
      fontSize: 12,
      fontWeight: 'bold',
      color: '#7f8c8d',
    },
    tipoButtonTextActive: {
      color: '#fff',
    },

    almacenSelector: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: '#ecf0f1',
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: 6,
    },
    almacenSelectorText: {
      flex: 1,
      fontSize: 12,
      fontWeight: 'bold',
      color: '#2c3e50',
    },
    almacenSelectorIcon: {
      fontSize: 12,
      color: '#7f8c8d',
      marginLeft: 8,
    },

    adminButtons: {
      marginBottom: 0,
    },
    iniciarButton: {
      backgroundColor: '#27ae60',
      padding: 12,
      borderRadius: 8,
      alignItems: 'center',
    },
    finalizarButton: {
      backgroundColor: '#e74c3c',
      padding: 12,
      borderRadius: 8,
      alignItems: 'center',
    },
    adminButtonText: {
      color: '#fff',
      fontWeight: 'bold',
      fontSize: 14,
    },
    finalizadoMensajeContainer: {
      backgroundColor: '#34495e',
      padding: 12,
      borderRadius: 8,
      alignItems: 'center',
    },
    finalizadoMensajeTexto: {
      color: '#f39c12',
      fontWeight: 'bold',
      fontSize: 14,
      marginBottom: 4,
    },
    finalizadoMensajeSubtexto: {
      color: '#ecf0f1',
      fontSize: 11,
      textAlign: 'center',
    },
    
    viewSelector: {
      flexDirection: 'row',
      marginHorizontal: 10,
      marginVertical: 8,
      borderRadius: 8,
      backgroundColor: '#e0e0e0',
      overflow: 'hidden',
    },
    viewButton: {
      flex: 1,
      paddingVertical: 10,
      alignItems: 'center',
    },
    activeButton: {
      backgroundColor: '#3498db',
    },
    viewButtonText: {
      color: '#fff',
      fontWeight: 'bold',
      fontSize: 12,
    },
    infoBanner: {
      backgroundColor: '#e8f4fd',
      padding: 10,
      marginHorizontal: 10,
      marginVertical: 8,
      borderRadius: 8,
      alignItems: 'center',
    },
    infoText: {
      color: '#2c3e50',
      fontSize: 12,
    },
    infoTextAdvertencia: {
      color: '#e74c3c',
      fontSize: 11,
      marginTop: 4,
    },
    statsRow: { 
      flexDirection: 'row', 
      padding: 5, 
      backgroundColor: '#fff', 
      marginBottom: 5 
    },
    statBox: { flex: 1, alignItems: 'center' },
    statNumber: { fontSize: 14, fontWeight: 'bold', color: '#3498db' },
    statLabel: { fontSize: 10, color: '#7f8c8d', marginTop: 3 },
    card: { 
      backgroundColor: '#fff', 
      margin: 8, 
      padding: 10, 
      borderRadius: 8, 
      elevation: 1 
    },
    barcode: { fontWeight: 'bold', fontSize: 13, color: '#2c3e50' },
    productName: { fontSize: 12, color: '#34495e', marginTop: 2 },
    lote: { fontSize: 10, color: '#7f8c8d', marginTop: 2 },
    usuario: { fontSize: 10, color: '#8e44ad', marginTop: 4 },
    quantityNew: { fontSize: 13, color: '#27ae60', fontWeight: 'bold', marginTop: 4 },

    lotesContainer: {
      marginTop: 6,
      backgroundColor: '#f8fafc',
      borderRadius: 6,
      padding: 6,
      borderLeftWidth: 3,
      borderLeftColor: '#3498db',
    },
    lotesTitle: {
      fontSize: 10,
      fontWeight: 'bold',
      color: '#2c3e50',
      marginBottom: 4,
    },
    loteRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 3,
      borderBottomWidth: 1,
      borderBottomColor: '#e2e8f0',
    },
    loteRowText: {
      flex: 1.2,
      fontSize: 10,
      color: '#334155',
      fontWeight: '600',
    },
    loteRowCant: {
      flex: 0.8,
      fontSize: 10,
      color: '#27ae60',
      fontWeight: 'bold',
      textAlign: 'center',
    },
    loteRowUbic: {
      flex: 1,
      fontSize: 10,
      color: '#3498db',
      textAlign: 'right',
    },
    verMasButton: {
      marginTop: 4,
      paddingVertical: 4,
      alignItems: 'center',
    },
    verMasText: {
      fontSize: 10,
      color: '#3498db',
      fontWeight: 'bold',
    },

    row: { 
      flexDirection: 'row', 
      justifyContent: 'flex-end', 
      alignItems: 'center', 
      marginTop: 8 
    },
    actionButtons: { 
      flexDirection: 'row', 
      gap: 6 
    },
    editProductButton: { 
      backgroundColor: '#9b59b6', 
      paddingHorizontal: 8, 
      paddingVertical: 4, 
      borderRadius: 4 
    },
    deleteButton: { 
      backgroundColor: '#e74c3c', 
      paddingHorizontal: 8, 
      paddingVertical: 4, 
      borderRadius: 4 
    },
    editText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
    deleteText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
    emptyContainer: { alignItems: 'center', padding: 30 },
    emptyTitle: { fontSize: 16, color: '#7f8c8d', marginBottom: 8 },
    emptyText: { fontSize: 13, color: '#95a5a6', textAlign: 'center' },
    buttonRow: { 
      flexDirection: 'row', 
      padding: 3, 
      paddingBottom: 10,
      backgroundColor: '#fff', 
      borderTopWidth: 1, 
      borderColor: '#ddd', 
      gap: 8 
    },
    button: { 
      flex: 1, 
      padding: 10, 
      borderRadius: 8, 
      alignItems: 'center' 
    },
    scanButton: { backgroundColor: '#3498db' },
    exportButton: { backgroundColor: '#27ae60' },
    buttonText: { color: '#fff', fontWeight: 'bold', fontSize: 12 },
    bottomSpace: {
      height: 60,
    },

    // MODAL DE ALMACÉN
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.6)',
      justifyContent: 'center',
      alignItems: 'center',
    },
    modalContent: {
      backgroundColor: '#fff',
      borderRadius: 12,
      padding: 20,
      width: '88%',
      maxHeight: '75%',
    },
    modalTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      textAlign: 'center',
      marginBottom: 15,
      color: '#2c3e50',
    },
    almacenOption: {
      padding: 15,
      borderBottomWidth: 1,
      borderBottomColor: '#eee',
      borderRadius: 8,
      marginBottom: 6,
      backgroundColor: '#f8fafc',
    },
    almacenOptionSelected: {
      backgroundColor: '#3498db',
    },
    almacenOptionBloqueado: {
      backgroundColor: '#f0f0f0',
      opacity: 0.6,
    },
    almacenOptionText: {
      fontSize: 15,
      color: '#2c3e50',
      fontWeight: '600',
    },
    almacenOptionTextSelected: {
      color: '#fff',
    },
    almacenOptionTextBloqueado: {
      color: '#95a5a6',
      fontStyle: 'italic',
    },
    modalEmptyText: {
      textAlign: 'center',
      color: '#95a5a6',
      padding: 20,
      fontSize: 13,
    },
    modalCloseButton: {
      marginTop: 15,
      padding: 12,
      backgroundColor: '#e74c3c',
      borderRadius: 8,
      alignItems: 'center',
    },
    modalCloseButtonText: {
      color: '#fff',
      fontSize: 14,
      fontWeight: 'bold',
    },
  });