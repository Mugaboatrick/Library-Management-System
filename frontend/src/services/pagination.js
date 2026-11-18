export const fetchAllPages = async (fetchPage, limit) => {
  const firstResponse = await fetchPage(1, limit);
  const firstRows = Array.isArray(firstResponse?.data?.data) ? firstResponse.data.data : [];
  const total = Number(firstResponse?.data?.pagination?.total);
  const pageCount = Number.isFinite(total) ? Math.max(1, Math.ceil(total / limit)) : 1;
  const rows = [...firstRows];

  for (let page = 2; page <= pageCount; page += 1) {
    const response = await fetchPage(page, limit);
    if (Array.isArray(response?.data?.data)) rows.push(...response.data.data);
  }

  return rows;
};
