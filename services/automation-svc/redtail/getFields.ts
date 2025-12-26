import getRedtailUdfFields from './settings/udf';

export const getFields = async ({ userkey }) => {
  const udfFields = await getRedtailUdfFields({ userkey });
  return {
    ...udfFields,
  };
};
