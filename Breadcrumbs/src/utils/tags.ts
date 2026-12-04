import { supabase } from './supabase';

export async function loadTags(): Promise<string[]> {
  const tags: string[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from('tags')
      .select('tag_name')
      .order('tag_name')
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    tags.push(...data.map(({ tag_name }) => tag_name as string));
    if (data.length < pageSize) return tags;
  }
}
