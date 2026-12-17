import { createContext, useContext, useState, type ReactNode } from 'react';

interface SelectedJobContextValue {
  selectedJobId: number | null;
  setSelectedJobId: (id: number | null) => void;
}

const SelectedJobContext = createContext<SelectedJobContextValue | undefined>(undefined);

export function SelectedJobProvider({ children }: { children: ReactNode }) {
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);
  return (
    <SelectedJobContext.Provider value={{ selectedJobId, setSelectedJobId }}>
      {children}
    </SelectedJobContext.Provider>
  );
}

export function useSelectedJob() {
  const ctx = useContext(SelectedJobContext);
  if (!ctx) {
    throw new Error('useSelectedJob must be used inside SelectedJobProvider');
  }
  return ctx;
}
