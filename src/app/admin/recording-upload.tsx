import { AdminLogin, AdminShell, useAdminSession } from '@/components/admin-shell';
import { AdminRecordingUpload } from '@/components/admin-recording-upload';
export default function RecordingUploadPage() {
  const session=useAdminSession();
  if (!session.token) return <AdminLogin onLogin={session.setToken}/>;
  return <AdminShell token={session.token} title="Upload a recording"><AdminRecordingUpload token={session.token}/></AdminShell>;
}
