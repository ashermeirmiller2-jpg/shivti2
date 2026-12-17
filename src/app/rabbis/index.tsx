import { useEffect, useState } from 'react';
import { PublicDirectory } from '@/components/public-site';
import { fetchPublicJson } from '@/lib/public-api-cache';
import { getInstantRabbis, subscribeCatalogUpdate } from '@/lib/instant-catalog';

type Rabbi = { id: string; name: string; description?: string };
type DirectoryPayload = { rabbis?: Rabbi[] };
export default function RabbisPage() {
  const [rabbis, setRabbis] = useState<Rabbi[]>(() => getInstantRabbis<Rabbi>());
  const [loading, setLoading] = useState(() => !getInstantRabbis<Rabbi>().length);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => subscribeCatalogUpdate(() => {
    const next = getInstantRabbis<Rabbi>();
    if (next.length) setRabbis(next);
  }), []);
  useEffect(() => {
    let active = true;
    setError(null);
    const hasInitial = getInstantRabbis<Rabbi>().length > 0;
    setLoading(!hasInitial);
    fetchPublicJson<DirectoryPayload>('/api/rabbis')
      .then((payload) => { if (active) setRabbis(payload.rabbis || []); })
      .catch(() => { if (active && !getInstantRabbis<Rabbi>().length) setError('The Rabbis directory could not be loaded. Please try again.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [retry]);
  return <PublicDirectory title="Rabbis" description="Listen by the voices and teachers behind Shivti." items={rabbis} kind="rabbi" loading={loading} status={error || (!loading && !rabbis.length ? 'No Rabbis are available yet.' : undefined)} onRetry={error ? () => setRetry((value) => value + 1) : undefined} />;
}
