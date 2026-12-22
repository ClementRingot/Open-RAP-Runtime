"! Round 3 (D194): a consumer of the travels, tested with the RAP BO test doubles of SAP.
CLASS zrt_cl_round3_bodoubles DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    TYPES ty_mapped   TYPE RESPONSE FOR MAPPED EARLY zrt_r_travel.
    TYPES ty_failed   TYPE RESPONSE FOR FAILED EARLY zrt_r_travel.
    TYPES ty_reported TYPE RESPONSE FOR REPORTED EARLY zrt_r_travel.

    "! Creates a booking for a travel.
    METHODS create_booking
      IMPORTING travel   TYPE zrt_r_travel-traveluuid
      EXPORTING mapped   TYPE ty_mapped
                failed   TYPE ty_failed
                reported TYPE ty_reported.

    "! The description of a travel, NONE without the travel.
    METHODS description
      IMPORTING travel        TYPE zrt_r_travel-traveluuid
      RETURNING VALUE(result) TYPE zrt_r_travel-description.

    "! Changes the description of a travel.
    METHODS describe
      IMPORTING travel      TYPE zrt_r_travel-traveluuid
                description TYPE zrt_r_travel-description
      EXPORTING failed      TYPE ty_failed.

    "! Accepts a travel; returns its new status.
    METHODS accept
      IMPORTING travel        TYPE zrt_r_travel-traveluuid
      RETURNING VALUE(result) TYPE zrt_r_travel-overallstatus.
ENDCLASS.

CLASS zrt_cl_round3_bodoubles IMPLEMENTATION.
  METHOD create_booking.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE BY \_Booking
        FIELDS ( BookingID CarrierID ConnectionID )
        WITH VALUE #( ( TravelUUID = travel
                        %target    = VALUE #( ( %cid = 'BOOKING_1' BookingID = '0001' CarrierID = 'LH' ConnectionID = '0400' ) ) ) )
      MAPPED mapped
      FAILED failed
      REPORTED reported.
  ENDMETHOD.

  METHOD description.
    READ ENTITIES OF zrt_r_travel
      ENTITY Travel
        FIELDS ( Description ) WITH VALUE #( ( TravelUUID = travel ) )
      RESULT DATA(travels)
      FAILED DATA(failed).
    result = COND #( WHEN failed-travel IS NOT INITIAL OR travels IS INITIAL THEN 'NONE' ELSE travels[ 1 ]-Description ).
  ENDMETHOD.

  METHOD describe.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        UPDATE FIELDS ( Description )
        WITH VALUE #( ( TravelUUID = travel Description = description ) )
      FAILED failed.
  ENDMETHOD.

  METHOD accept.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        EXECUTE acceptTravel FROM VALUE #( ( TravelUUID = travel ) )
      RESULT DATA(travels).
    result = VALUE #( travels[ 1 ]-%param-OverallStatus OPTIONAL ).
  ENDMETHOD.
ENDCLASS.
