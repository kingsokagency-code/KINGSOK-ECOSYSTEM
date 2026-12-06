/**
 * KINGSOK WhatsApp Bot — Baileys Auth State Adapter
 *
 * Persists WhatsApp multi-device credentials & Signal encryption keys in
 * Supabase (`whatsapp_auth_state` table) when running in cloud mode so container
 * restarts/redeploys on Railway/Render never log out your WhatsApp session.
 *
 * Automatically falls back to local file auth (`useMultiFileAuthState`) when
 * running in local mode.
 */

import {
  AuthenticationCreds,
  AuthenticationState,
  BufferJSON,
  initAuthCreds,
  SignalDataTypeMap,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import {
  clearLocalAuthDir,
  getAdminSupabaseClient,
  getLocalAuthDirPath,
  resolveStorageMode,
} from './storage';

const SESSION_ID = 'default';

export async function createBotAuthState(): Promise<{
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
  clearAuth: () => Promise<void>;
}> {
  const { mode } = await resolveStorageMode(true);

  if (mode === 'local') {
    const authDir = getLocalAuthDirPath();
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    return {
      state,
      saveCreds,
      clearAuth: async () => {
        clearLocalAuthDir();
      },
    };
  }

  const supabase = getAdminSupabaseClient()!;

  const readData = async <T>(keyId: string): Promise<T | null> => {
    const { data, error } = await supabase
      .from('whatsapp_auth_state')
      .select('value')
      .eq('session_id', SESSION_ID)
      .eq('key_id', keyId)
      .maybeSingle();

    if (error || !data) return null;
    try {
      const jsonStr = JSON.stringify(data.value);
      return JSON.parse(jsonStr, BufferJSON.reviver) as T;
    } catch {
      return null;
    }
  };

  const writeData = async (keyId: string, value: unknown): Promise<void> => {
    const serialized = JSON.parse(JSON.stringify(value, BufferJSON.replacer));
    const { error } = await supabase.from('whatsapp_auth_state').upsert(
      {
        session_id: SESSION_ID,
        key_id: keyId,
        value: serialized,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'session_id,key_id' }
    );
    if (error) {
      throw new Error(`Failed saving Baileys auth key (${keyId}): ${error.message}`);
    }
  };

  const removeData = async (keyId: string): Promise<void> => {
    await supabase
      .from('whatsapp_auth_state')
      .delete()
      .eq('session_id', SESSION_ID)
      .eq('key_id', keyId);
  };

  const creds: AuthenticationCreds =
    (await readData<AuthenticationCreds>('creds')) || initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
          const result: { [id: string]: SignalDataTypeMap[T] } = {};
          if (ids.length === 0) return result;

          const keyIds = ids.map((id) => `${type}-${id}`);
          const { data } = await supabase
            .from('whatsapp_auth_state')
            .select('key_id, value')
            .eq('session_id', SESSION_ID)
            .in('key_id', keyIds);

          const map = new Map<string, any>();
          if (Array.isArray(data)) {
            for (const row of data) {
              try {
                map.set(
                  row.key_id,
                  JSON.parse(JSON.stringify(row.value), BufferJSON.reviver)
                );
              } catch {
                // Skip malformed key
              }
            }
          }

          for (const id of ids) {
            const val = map.get(`${type}-${id}`);
            if (val !== undefined) {
              result[id] = val;
            }
          }
          return result;
        },
        set: async (data) => {
          const tasks: Promise<void>[] = [];
          for (const category of Object.keys(data) as Array<keyof SignalDataTypeMap>) {
            const categoryData = data[category];
            if (!categoryData) continue;
            for (const id of Object.keys(categoryData)) {
              const value = categoryData[id];
              const keyId = `${category}-${id}`;
              if (value) {
                tasks.push(writeData(keyId, value));
              } else {
                tasks.push(removeData(keyId));
              }
            }
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: async () => {
      await writeData('creds', creds);
    },
    clearAuth: async () => {
      await supabase
        .from('whatsapp_auth_state')
        .delete()
        .eq('session_id', SESSION_ID);
    },
  };
}
