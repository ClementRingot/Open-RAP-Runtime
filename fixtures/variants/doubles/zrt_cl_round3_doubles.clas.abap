"! Round 3 (D186): code that reads the database, tested with the test doubles of SAP.
CLASS zrt_cl_round3_doubles DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    "! The number of travels of an agency, read from the table.
    METHODS travels_of_agency
      IMPORTING agency        TYPE zrt_travel-agency_id
      RETURNING VALUE(result) TYPE i.

    "! The same, read from the CDS view entity on the table.
    METHODS travels_of_agency_cds
      IMPORTING agency        TYPE zrt_travel-agency_id
      RETURNING VALUE(result) TYPE i.

    "! The description of a travel, read from the projection view.
    METHODS description
      IMPORTING id            TYPE zrt_travel-travel_id
      RETURNING VALUE(result) TYPE zrt_c_travel-description.
ENDCLASS.

CLASS zrt_cl_round3_doubles IMPLEMENTATION.
  METHOD travels_of_agency.
    SELECT COUNT( * ) FROM zrt_travel WHERE agency_id = @agency INTO @result.
  ENDMETHOD.

  METHOD travels_of_agency_cds.
    SELECT COUNT( * ) FROM zrt_r_travel WHERE agencyid = @agency INTO @result.
  ENDMETHOD.

  METHOD description.
    SELECT SINGLE FROM zrt_c_travel FIELDS description WHERE travelid = @id INTO @result.
  ENDMETHOD.
ENDCLASS.
