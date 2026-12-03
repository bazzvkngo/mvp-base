import React from "react";

import VeterinaryRoutes from "../features/veterinary/VeterinaryRoutes";


function VeterinaryPage({
  businessId,
  countryCode,
  role,
  professionalUid,
  staffScope,
}) {
  return (
    <VeterinaryRoutes
      businessId={businessId}
      countryCode={countryCode}
      role={role}
      professionalUid={professionalUid}
      staffScope={staffScope}
    />
  );
}


export default VeterinaryPage;
