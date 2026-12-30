import { useEffect, useState } from 'react';
import { WebAdbPanel } from './components/WebAdbPanel';

export default function App() {
  const [isDark, setIsDark] = useState<boolean>(true);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  return (
    <WebAdbPanel
      isDark={isDark}
      onToggleTheme={() => setIsDark((prev) => !prev)}
    />
  );
}
