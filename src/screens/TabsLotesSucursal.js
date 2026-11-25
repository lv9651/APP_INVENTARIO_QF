import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

export default function TabsSucursalSelector({ 
  tabActivo, 
  setTabActivo, 
  countOrvit = 0, 
  countQfAlmacen = 0 
}) {
  return (
    <View style={styles.tabsContainer}>
      <TouchableOpacity
        style={[styles.tab, tabActivo === 'ORVIT' && styles.tabActive]}
        onPress={() => setTabActivo('ORVIT')}
      >
        <Text style={[styles.tabText, tabActivo === 'ORVIT' && styles.tabTextActive]}>
          🏬 ORVIT ({countOrvit})
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.tab, tabActivo === 'QF_ALMACEN' && styles.tabActive]}
        onPress={() => setTabActivo('QF_ALMACEN')}
      >
        <Text style={[styles.tabText, tabActivo === 'QF_ALMACEN' && styles.tabTextActive]}>
          🏬 QF ALMACEN ({countQfAlmacen})
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  tabsContainer: {
    flexDirection: 'row',
    backgroundColor: '#e0e0e0',
    borderRadius: 8,
    overflow: 'hidden',
    marginBottom: 12,
  },
  tab: { flex: 1, paddingVertical: 10, alignItems: 'center' },
  tabActive: { backgroundColor: '#3498db' },
  tabText: { fontSize: 12, fontWeight: 'bold', color: '#7f8c8d' },
  tabTextActive: { color: '#fff' },
});