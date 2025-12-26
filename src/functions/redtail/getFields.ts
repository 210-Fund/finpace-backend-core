import getRedtailUdfFields from './settings/udf';
// import fixedFields from './fixedFields.json';

export const getFields = async ({ userkey }) => {
  const udfFields = await getRedtailUdfFields({ userkey });
  return {
    // ...fixedFields,
    ...udfFields,
  };
};
