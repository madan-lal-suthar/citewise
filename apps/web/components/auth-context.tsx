'use client';

import type { PublicUser } from '@citewise/shared';
import { createContext, useContext } from 'react';

export const AuthContext = createContext<PublicUser | null>(null);
export const useUser = () => useContext(AuthContext);
