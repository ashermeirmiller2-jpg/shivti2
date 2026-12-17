import { Linking, Pressable, Text } from 'react-native';
export function AdminRecordingUpload(_: {token:string}) {
  return <Pressable accessibilityRole="link" onPress={()=>void Linking.openURL('https://shivtitorah.com/admin/recording-upload')}>
    <Text style={{color:'#086368',padding:16,textDecorationLine:'underline'}}>Open Shivti web admin to select a recording from this device.</Text>
  </Pressable>;
}
