let scores = [];

let driverLookup = {};

let scoreFilter = "all";



async function load(){


    if(!API.requireAuth())
        return;



    await SiteHeader.mount({

        active:"safety-scores"

    });



    try{


        await loadDrivers();



        scores = await API.get(
            "/api/driver-safety-scores"
        );



        wireToolbar();

        wireFilters();

        render();



    }

    catch(err){


        document.getElementById("rows").innerHTML =

        `
        <tr>

        <td colspan="4">

        Cannot load safety scores:
        ${UI.escapeHtml(err.message)}

        </td>

        </tr>
        `;


    }


}








async function loadDrivers(){


    const data = await API.get(
        "/api/drivers"
    );



    data.forEach(d=>{


        driverLookup[d.DriverId]={


            name:
            d.FullName || "-",


            depot:
            d.DepotName || "-"


        };


    });


}









function render(){



    const keyword =

    document.getElementById("search")
    ?.value
    .toLowerCase()
    || "";





    const filtered = scores.filter(s=>{


        const driver =

        driverLookup[s.DriverId]?.name
        || "";




        if(
            !driver
            .toLowerCase()
            .includes(keyword)
        )

        return false;





        if(scoreFilter==="below50")

            return s.Score <= 50;





        if(scoreFilter==="below75")

            return s.Score <= 75;





        if(scoreFilter==="month")


            return (

                s.ScoreYear === new Date().getFullYear()

                &&

                s.ScoreMonth === new Date().getMonth()+1

            );




        return true;



    });








    document.getElementById("rows").innerHTML =



    filtered.length ?



    filtered.map(s=>{



        const score = s.Score;



        const color = getTrendColor(score);




        return `


        <tr class="score-row"

        onclick="openScoreDetail(${s.ScoreId})">



            <td>


            ${UI.escapeHtml(

                driverLookup[s.DriverId]?.name || "-"

            )}



            </td>




            <td>


            ${UI.escapeHtml(

                driverLookup[s.DriverId]?.depot || "-"

            )}



            </td>





            <td>


                <div class="trend">


                    <span class="bar ${color}"></span>

                    <span class="bar ${color}"></span>

                    <span class="bar ${color}"></span>

                    <span class="bar ${color}"></span>


                </div>



            </td>





            <td class="score-number">


                ${score}



            </td>




        </tr>



        `;



    }).join("")



    :



    `

    <tr>

    <td colspan="4">

    No safety scores found.

    </td>

    </tr>

    `;



}









function wireToolbar(){


    const search =
    document.getElementById("search");



    if(search){


        search.addEventListener(

            "input",

            render

        );


    }


}









function wireFilters(){



    document
    .querySelectorAll(".score-filter")
    .forEach(btn=>{



        btn.onclick = ()=>{



            document
            .querySelectorAll(".score-filter")
            .forEach(b=>

                b.classList.remove("active")

            );



            btn.classList.add("active");





            const text =
            btn.innerText.toLowerCase();





            if(text.includes("50")){


                scoreFilter="below50";


            }

            else if(text.includes("75")){


                scoreFilter="below75";


            }

            else if(text.includes("month")){


                scoreFilter="month";


            }

            else{


                scoreFilter="all";


            }





            render();



        };



    });


}









function getTrendColor(score){



    if(score >= 80){


        return "trend-green";


    }




    if(score >= 50){


        return "trend-yellow";


    }





    return "trend-red";


}









function openScoreDetail(id){


    window.location.href =

    `safety-score-detail.html?id=${id}`;


}







load();